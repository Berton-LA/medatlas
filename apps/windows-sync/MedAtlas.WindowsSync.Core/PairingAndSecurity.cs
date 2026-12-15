using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;

namespace MedAtlas.WindowsSync.Core;

/// <summary>
/// Enforces Origin, Host, single-use time-limited pairing codes, WebCrypto ECDSA P-256
/// challenge-response verification, and replay/rate-limit protection.
/// </summary>
public sealed class PairingAndSecurity
{
    public const string OfficialOrigin = "https://berton-la.github.io";
    private readonly HashSet<string> _allowedOrigins;
    private readonly ConcurrentDictionary<string, DateTimeOffset> _usedNonces = new();
    private readonly ConcurrentDictionary<string, (int Failures, DateTimeOffset LockedUntil)> _rateLimits = new();

    private string? _activePairingCode;
    private DateTimeOffset _pairingExpiresAt;
    private int _pairingAttemptsRemaining;

    public PairingAndSecurity(IEnumerable<string>? extraDevOrigins = null)
    {
        _allowedOrigins = new HashSet<string>(StringComparer.Ordinal) { OfficialOrigin };
        if (extraDevOrigins is not null)
        {
            foreach (var o in extraDevOrigins)
            {
                if (!string.IsNullOrWhiteSpace(o) && o != "*")
                {
                    _allowedOrigins.Add(o.TrimEnd('/'));
                }
            }
        }
    }

    public bool IsAllowedOrigin(string? origin)
    {
        if (string.IsNullOrWhiteSpace(origin) || origin == "null" || origin == "*") return false;
        return _allowedOrigins.Contains(origin.TrimEnd('/'));
    }

    public static bool IsLoopbackHost(string? host)
    {
        if (string.IsNullOrWhiteSpace(host)) return false;
        var h = host.Split(':')[0];
        return h is "127.0.0.1" or "localhost";
    }

    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.Synchronized)]
    public string StartPairingSession(TimeSpan? ttl = null)
    {
        var code = RandomNumberGenerator.GetInt32(100000, 999999).ToString();
        _activePairingCode = code;
        _pairingExpiresAt = DateTimeOffset.UtcNow.Add(ttl ?? TimeSpan.FromMinutes(3));
        _pairingAttemptsRemaining = 5;
        return code;
    }

    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.Synchronized)]
    public bool TryCompletePairing(
        string pairingCode,
        string origin,
        string deviceId,
        string publicKeySpkiBase64,
        out PairedDeviceRecord? device,
        out string error)
    {
        device = null;
        if (!IsAllowedOrigin(origin))
        {
            error = "拒絕未授權的 Origin。";
            return false;
        }
        if (_activePairingCode is null || DateTimeOffset.UtcNow > _pairingExpiresAt)
        {
            error = "配對碼已過期，請在 Windows 助手重新產生。";
            return false;
        }
        if (_pairingAttemptsRemaining <= 0)
        {
            _activePairingCode = null;
            error = "配對嘗試次數過多，已鎖定本次配對碼。";
            return false;
        }
        _pairingAttemptsRemaining--;
        if (!CryptographicOperations.FixedTimeEquals(
                Encoding.UTF8.GetBytes(pairingCode.Trim()),
                Encoding.UTF8.GetBytes(_activePairingCode)))
        {
            error = "配對碼不正確。";
            return false;
        }

        // Validate ECDSA P-256 SPKI public key
        try
        {
            using var ecdsa = ECDsa.Create();
            var spki = Convert.FromBase64String(publicKeySpkiBase64);
            ecdsa.ImportSubjectPublicKeyInfo(spki, out int consumed);
            if (consumed != spki.Length || string.IsNullOrWhiteSpace(deviceId) || deviceId.Length > 80 ||
                ecdsa.ExportParameters(false).Curve.Oid.Value != ECCurve.NamedCurves.nistP256.Oid.Value)
            {
                error = "無效的裝置識別或金鑰格式。";
                return false;
            }
        }
        catch
        {
            error = "無效的裝置公鑰格式。";
            return false;
        }

        var fpBytes = SHA256.HashData(Convert.FromBase64String(publicKeySpkiBase64));
        var fingerprint = Convert.ToHexString(fpBytes)[..16];
        device = new PairedDeviceRecord(
            deviceId,
            origin,
            publicKeySpkiBase64,
            fingerprint,
            DateTimeOffset.UtcNow.ToString("O"),
            false);

        // Single-use: invalidate immediately
        _activePairingCode = null;
        error = string.Empty;
        return true;
    }

    public bool VerifySignedRequest(
        PairedDeviceRecord device,
        string nonce,
        long timestampMs,
        string method,
        string path,
        string signatureBase64,
        out string error)
    {
        if (device.Revoked)
        {
            error = "此裝置配對已撤銷。";
            return false;
        }
        if (_rateLimits.TryGetValue(device.DeviceId, out var rl) && DateTimeOffset.UtcNow < rl.LockedUntil)
        {
            error = "驗證失敗次數過多，請稍後再試。";
            return false;
        }

        var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        if (timestampMs < nowMs - 120_000 || timestampMs > nowMs + 120_000 || string.IsNullOrEmpty(nonce) || nonce.Length > 128)
        {
            error = "請求時間戳過期（超過 120 秒）。";
            return false;
        }

        foreach (var item in _usedNonces)
            if (item.Value < DateTimeOffset.UtcNow) _usedNonces.TryRemove(item.Key, out _);
        var nonceKey = $"{device.DeviceId}::{nonce}";
        if (!_usedNonces.TryAdd(nonceKey, DateTimeOffset.UtcNow.AddMinutes(5)))
        {
            error = "偵測到重放攻擊（Nonce 已使用）。";
            return false;
        }

        try
        {
            using var ecdsa = ECDsa.Create();
            ecdsa.ImportSubjectPublicKeyInfo(Convert.FromBase64String(device.PublicKeySpkiBase64), out _);
            var payload = Encoding.UTF8.GetBytes($"{method.ToUpperInvariant()}\n{path}\n{timestampMs}\n{nonce}");
            var sig = Convert.FromBase64String(signatureBase64);
            var ok = ecdsa.VerifyData(payload, sig, HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
            if (!ok)
            {
                RecordFailure(device.DeviceId);
                error = "裝置簽章驗證失敗。";
                return false;
            }
            _rateLimits.TryRemove(device.DeviceId, out _);
            error = string.Empty;
            return true;
        }
        catch
        {
            RecordFailure(device.DeviceId);
            error = "簽章格式錯誤。";
            return false;
        }
    }

    private void RecordFailure(string deviceId)
    {
        _rateLimits.AddOrUpdate(
            deviceId,
            _ => (1, DateTimeOffset.MinValue),
            (_, prev) =>
            {
                var next = prev.Failures + 1;
                return next >= 5 ? (next, DateTimeOffset.UtcNow.AddMinutes(2)) : (next, DateTimeOffset.MinValue);
            });
    }
}
