using System.Net;
using System.Text;
using System.Text.Json;

namespace MedAtlas.WindowsSync.Core;

/// <summary>
/// Minimal loopback-only HTTP server on 127.0.0.1:11436 for MedAtlas Web <-> Windows Sync handoff.
/// Strictly rejects non-loopback hosts, unauthorized Origins, wildcard CORS, and unauthenticated requests.
/// All private responses include Cache-Control: no-store.
/// </summary>
public sealed class LoopbackServer : IDisposable
{
    private readonly HttpListener _listener = new();
    private readonly PairingAndSecurity _security;
    private readonly SyncDatabase _db;
    private readonly Func<SyncStatusSummary> _getStatus;
    private readonly Action _triggerSync;
    private CancellationTokenSource? _cts;

    public int Port { get; }

    public LoopbackServer(
        int port,
        PairingAndSecurity security,
        SyncDatabase db,
        Func<SyncStatusSummary> getStatus,
        Action triggerSync)
    {
        Port = port;
        _security = security;
        _db = db;
        _getStatus = getStatus;
        _triggerSync = triggerSync;
        _listener.Prefixes.Add($"http://127.0.0.1:{port}/");
    }

    public void Start()
    {
        _cts = new CancellationTokenSource();
        _listener.Start();
        _ = Task.Run(() => AcceptLoopAsync(_cts.Token));
    }

    private async Task AcceptLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested && _listener.IsListening)
        {
            try
            {
                var ctx = await _listener.GetContextAsync();
                _ = Task.Run(() => HandleContextAsync(ctx), ct);
            }
            catch (HttpListenerException) when (ct.IsCancellationRequested) { break; }
            catch (ObjectDisposedException) { break; }
            catch { /* keep alive */ }
        }
    }

    private async Task HandleContextAsync(HttpListenerContext ctx)
    {
        var req = ctx.Request;
        var res = ctx.Response;
        res.Headers["Cache-Control"] = "no-store, max-age=0";
        res.Headers["X-Content-Type-Options"] = "nosniff";

        var origin = req.Headers["Origin"];
        var host = req.Headers["Host"];

        if (!PairingAndSecurity.IsLoopbackHost(host))
        {
            await WriteJsonAsync(res, 403, new { error = "Forbidden Host" });
            return;
        }
        if (origin is not null && !_security.IsAllowedOrigin(origin))
        {
            await WriteJsonAsync(res, 403, new { error = "Forbidden Origin" });
            return;
        }
        if (origin is not null)
        {
            res.Headers["Access-Control-Allow-Origin"] = origin;
            res.Headers["Vary"] = "Origin";
            res.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
            res.Headers["Access-Control-Allow-Headers"] = "Content-Type, X-MedAtlas-Device-Id, X-MedAtlas-Timestamp, X-MedAtlas-Nonce, X-MedAtlas-Signature";
        }
        if (req.HttpMethod == "OPTIONS")
        {
            res.StatusCode = 204;
            res.Close();
            return;
        }

        var path = req.Url?.AbsolutePath ?? "/";
        if (req.HttpMethod == "GET" && path == "/health")
        {
            var st = _getStatus();
            await WriteJsonAsync(res, 200, new
            {
                ok = true,
                helperVersion = st.HelperVersion,
                port = st.Port,
                isPaused = st.IsPaused,
                isSyncing = st.IsSyncing,
            });
            return;
        }

        if (req.HttpMethod == "POST" && path == "/pair")
        {
            if (origin is null)
            {
                await WriteJsonAsync(res, 403, new { error = "Origin required" });
                return;
            }
            using var reader = new StreamReader(req.InputStream, Encoding.UTF8);
            var body = await reader.ReadToEndAsync();
            if (body.Length > 16_384)
            {
                await WriteJsonAsync(res, 413, new { error = "Payload too large" });
                return;
            }
            var doc = JsonSerializer.Deserialize<JsonElement>(body);
            var code = doc.GetProperty("pairingCode").GetString() ?? "";
            var deviceId = doc.GetProperty("deviceId").GetString() ?? "";
            var pubKey = doc.GetProperty("publicKeySpkiBase64").GetString() ?? "";

            if (!_security.TryCompletePairing(code, origin, deviceId, pubKey, out var device, out var err) || device is null)
            {
                await WriteJsonAsync(res, 401, new { error = err });
                return;
            }
            _db.UpsertPairedDevice(device);
            await WriteJsonAsync(res, 200, new { paired = true, deviceId = device.DeviceId, fingerprint = device.Fingerprint });
            return;
        }

        // All remaining endpoints require signed paired-device authentication
        var devId = req.Headers["X-MedAtlas-Device-Id"] ?? "";
        var tsStr = req.Headers["X-MedAtlas-Timestamp"] ?? "0";
        var nonce = req.Headers["X-MedAtlas-Nonce"] ?? "";
        var sig = req.Headers["X-MedAtlas-Signature"] ?? "";
        var pairedDev = _db.GetPairedDevice(devId);
        string authErr = "";
        if (pairedDev is null || !long.TryParse(tsStr, out var tsMs) ||
            !_security.VerifySignedRequest(pairedDev, nonce, tsMs, req.HttpMethod, path, sig, out authErr))
        {
            await WriteJsonAsync(res, 401, new { error = pairedDev is null ? "未配對的裝置" : authErr });
            return;
        }

        if (req.HttpMethod == "GET" && path == "/status")
        {
            await WriteJsonAsync(res, 200, _getStatus());
            return;
        }

        if (req.HttpMethod == "GET" && path == "/delta")
        {
            var scope = req.QueryString["scope"] ?? "";
            long.TryParse(req.QueryString["generation"], out var gen);
            long.TryParse(req.QueryString["after"], out var after);
            var page = _db.ReadDeltaPage(scope, gen, after, 100);
            await WriteJsonAsync(res, 200, page);
            return;
        }

        if (req.HttpMethod == "POST" && path == "/ack")
        {
            using var reader = new StreamReader(req.InputStream, Encoding.UTF8);
            var doc = JsonSerializer.Deserialize<JsonElement>(await reader.ReadToEndAsync());
            var scope = doc.GetProperty("scope").GetString() ?? "";
            var ackedSeq = doc.GetProperty("ackedSeq").GetInt64();
            _db.AckDeviceCursor(pairedDev.DeviceId, scope, ackedSeq);
            await WriteJsonAsync(res, 200, new { acked = true, ackedSeq });
            return;
        }

        if (req.HttpMethod == "POST" && path == "/sync-now")
        {
            _triggerSync();
            await WriteJsonAsync(res, 202, new { triggered = true });
            return;
        }

        await WriteJsonAsync(res, 404, new { error = "Not found" });
    }

    private static async Task WriteJsonAsync(HttpListenerResponse res, int status, object payload)
    {
        res.StatusCode = status;
        res.ContentType = "application/json; charset=utf-8";
        var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(payload));
        res.ContentLength64 = bytes.Length;
        await res.OutputStream.WriteAsync(bytes);
        res.Close();
    }

    public void Dispose()
    {
        _cts?.Cancel();
        if (_listener.IsListening) _listener.Stop();
        _listener.Close();
    }
}
