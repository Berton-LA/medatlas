using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

namespace MedAtlas.WindowsSync.Core;

public interface ISecretStore
{
    void SetSecret(string key, string value);
    string? GetSecret(string key);
    void DeleteSecret(string key);
    void ClearAll();
}

/// <summary>
/// Windows DPAPI CurrentUser encrypted secret store (never writes plaintext tokens to disk/SQLite).
/// On non-Windows hosts (e.g. Linux CI/dev), uses AES-GCM with an ephemeral per-process key.
/// </summary>
public sealed class DpapiSecretStore : ISecretStore
{
    private readonly string _secretsDir;
    private readonly byte[] _ephemeralKey = RandomNumberGenerator.GetBytes(32);

    public DpapiSecretStore(string baseAppDataDir)
    {
        _secretsDir = Path.Combine(baseAppDataDir, "secrets");
        Directory.CreateDirectory(_secretsDir);
    }

    private string PathFor(string key)
    {
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key)));
        return Path.Combine(_secretsDir, $"{hash}.bin");
    }

    public void SetSecret(string key, string value)
    {
        var plain = Encoding.UTF8.GetBytes(value);
        byte[] cipher;
        if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows))
        {
            cipher = ProtectedData.Protect(plain, null, DataProtectionScope.CurrentUser);
        }
        else
        {
            var nonce = RandomNumberGenerator.GetBytes(12);
            var tag = new byte[16];
            var body = new byte[plain.Length];
            using var aes = new AesGcm(_ephemeralKey, 16);
            aes.Encrypt(nonce, plain, body, tag);
            cipher = nonce.Concat(tag).Concat(body).ToArray();
        }
        var path = PathFor(key);
        var staging = path + "." + Guid.NewGuid().ToString("N");
        try { File.WriteAllBytes(staging, cipher); File.Move(staging, path, true); }
        finally { File.Delete(staging); }
    }

    public string? GetSecret(string key)
    {
        var path = PathFor(key);
        if (!File.Exists(path)) return null;
        var cipher = File.ReadAllBytes(path);
        byte[] plain;
        if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows))
        {
            plain = ProtectedData.Unprotect(cipher, null, DataProtectionScope.CurrentUser);
        }
        else
        {
            if (cipher.Length < 28) return null;
            var nonce = cipher[..12];
            var tag = cipher[12..28];
            var body = cipher[28..];
            plain = new byte[body.Length];
            using var aes = new AesGcm(_ephemeralKey, 16);
            aes.Decrypt(nonce, body, tag, plain);
        }
        return Encoding.UTF8.GetString(plain);
    }

    public void DeleteSecret(string key)
    {
        var path = PathFor(key);
        if (File.Exists(path)) File.Delete(path);
    }

    public void ClearAll()
    {
        if (Directory.Exists(_secretsDir))
        {
            foreach (var f in Directory.GetFiles(_secretsDir, "*.bin"))
            {
                File.Delete(f);
            }
        }
    }
}
