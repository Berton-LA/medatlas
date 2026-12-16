using System.Collections.Specialized;
using System.Net;
using System.Text;
using System.Text.Json;

namespace MedAtlas.WindowsSync.Core;

/// <summary>
/// Minimal loopback-only HTTP server on 127.0.0.1:11436 for MedAtlas Web <-> Windows Sync handoff.
/// Strictly rejects non-loopback hosts, unauthorized Origins, wildcard CORS, and unauthenticated requests.
/// All private responses include Cache-Control: no-store.
/// </summary>
public sealed record LocalRequest(string HttpMethod, string RawUrl, NameValueCollection Headers,
    NameValueCollection QueryString, string Body);
public sealed class LocalResponse
{
    public int StatusCode { get; set; } = 500;
    public NameValueCollection Headers { get; } = new();
    public byte[] Body { get; set; } = Array.Empty<byte>();
}

public sealed class LoopbackServer
{
    private readonly SemaphoreSlim _serial = new(1, 1);
    private readonly PairingAndSecurity _security;
    private readonly SyncDatabase _db;
    private readonly Func<SyncStatusSummary> _getStatus;
    private readonly Func<bool> _triggerSync;
    private readonly Func<PairedDeviceRecord, Task<bool>> _confirmPair;
    private readonly Func<DriveBoundary,Task<bool>>? _configure;
    public Func<string,long,string,string?,object?>? ReadShelf {get;init;}
    private bool Active(string scope,long generation)
    {
        var s = _getStatus();
        return _configure == null || (s.AccountKey != null && s.RootFolderId != null && s.LastSyncAt != null &&
              s.Generation == generation && s.AccountKey+"::"+s.RootFolderId == scope && !s.IsPaused);
    }

    public int Port { get; }

    public LoopbackServer(
        int port,
        PairingAndSecurity security,
        SyncDatabase db,
        Func<SyncStatusSummary> getStatus,
        Func<bool> triggerSync, Func<PairedDeviceRecord, Task<bool>> confirmPair,
        Func<DriveBoundary,Task<bool>>? configure = null)
    {
        _configure = configure;
        Port = port;
        _security = security;
        _db = db;
        _getStatus = getStatus;
        _triggerSync = triggerSync;
        _confirmPair = confirmPair;
    }

    public async Task<LocalResponse> DispatchAsync(LocalRequest req, CancellationToken ct = default)
    {
        var response = new LocalResponse();
        if (!await _serial.WaitAsync(TimeSpan.FromSeconds(2), ct))
        {
            response.StatusCode = 503;
            return response;
        }
        try { await HandleContextAsync(req, response); }
        catch (Exception ex) when (ex is IOException or JsonException or KeyNotFoundException or InvalidOperationException or FormatException)
        {
            WriteJson(response, 400, new { error = "Invalid request" });
        }
        finally { _serial.Release(); }
        return response;
    }

    private async Task HandleContextAsync(LocalRequest req, LocalResponse res)
    {
        res.Headers["Cache-Control"] = "no-store, max-age=0";
        res.Headers["X-Content-Type-Options"] = "nosniff";

        var origin = req.Headers["Origin"];
        var host = req.Headers["Host"];

        if (host != $"127.0.0.1:{Port}")
        {
            WriteJson(res, 403, new { error = "Forbidden Host" });
            return;
        }
        if (!_security.IsAllowedOrigin(origin))
        {
            WriteJson(res, 403, new { error = "Forbidden Origin" });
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
            return;
        }

        var path = req.RawUrl.Split('?', 2)[0];
        if (req.HttpMethod == "GET" && path == "/health")
        {
            var st = _getStatus();
            WriteJson(res, 200, new
            {
                ok = true,
                helperVersion = st.HelperVersion,
                requiresLocalConfirmation = true,
                backgroundCatalog = _configure != null,
                port = st.Port,
                isPaused = st.IsPaused,
                isSyncing = st.IsSyncing,
            });
            return;
        }

        var body = req.Body;
        if (Encoding.UTF8.GetByteCount(body) > 16384 || (req.HttpMethod != "POST" && body.Length != 0))
        {
            WriteJson(res, 413, new { error = "Invalid size" });
            return;
        }
        if (req.HttpMethod == "POST" && path == "/pair")
        {
            var doc = JsonSerializer.Deserialize<JsonElement>(body);
            var code = doc.GetProperty("pairingCode").GetString() ?? "";
            var deviceId = doc.GetProperty("deviceId").GetString() ?? "";
            var pubKey = doc.GetProperty("publicKeySpkiBase64").GetString() ?? "";

            if (!_security.TryCompletePairing(code, origin!, deviceId, pubKey, out var device, out var err) || device is null)
            {
                WriteJson(res, 401, new { error = err });
                return;
            }
            if (!await _confirmPair(device))
            {
                WriteJson(res, 403, new { paired = false, error = "未在助手確認" });
                return;
            }
            _db.UpsertPairedDevice(device);
            WriteJson(res, 200, new { paired = true, deviceId = device.DeviceId, fingerprint = device.Fingerprint });
            return;
        }

        // All remaining endpoints require signed paired-device authentication
        var devId = req.Headers["X-MedAtlas-Device-Id"] ?? "";
        var tsStr = req.Headers["X-MedAtlas-Timestamp"] ?? "0";
        var nonce = req.Headers["X-MedAtlas-Nonce"] ?? "";
        var sig = req.Headers["X-MedAtlas-Signature"] ?? "";
        var pairedDev = _db.GetPairedDevice(devId);
        string authErr = "";
        var signedResource = req.RawUrl + "\n" + body;
        if (pairedDev is null || origin != pairedDev.Origin || !long.TryParse(tsStr, out var tsMs) ||
            !_security.VerifySignedRequest(pairedDev, nonce, tsMs, req.HttpMethod, signedResource, sig, out authErr))
        {
            WriteJson(res, 401, new { error = pairedDev is null ? "未配對的裝置" : authErr });
            return;
        }

        if (req.HttpMethod == "GET" && path == "/status")
        {
            WriteJson(res, 200, _getStatus());
            return;
        }

        if (req.HttpMethod == "POST" && path == "/configure" && _configure != null)
        {
            var cfg=JsonSerializer.Deserialize<DriveBoundary>(body,JsonSerializerOptions.Web);
            var ok=cfg != null && cfg.Valid() && await _configure(cfg);
            WriteJson(res,ok?200:409,new { configured=ok, generation=ok?_getStatus().Generation:0 });
            return;
        }
        if(req.HttpMethod=="GET" && path=="/shelf" && ReadShelf!=null){
            var scope=req.QueryString["scope"]??"";
            var st=_getStatus();
            if(!long.TryParse(req.QueryString["generation"],out var gen)||!Active(scope,gen)||
               st.IsSyncing || st.LastError!=null || !_db.IsCurrentScope(scope,gen)){
                WriteJson(res,409,new {error="inactive"});return;
            }
            var part=req.QueryString["part"]??"";
            var data=ReadShelf(scope,gen,part,req.QueryString["handle"]);
            if(data==null||st!=_getStatus())WriteJson(res,409,new {error="unavailable"});
            else WriteJson(res,200,data);
            return;
        }

        if (req.HttpMethod == "GET" && path == "/delta")
        {
            var scope = req.QueryString["scope"] ?? "";
            if (!long.TryParse(req.QueryString["generation"], out var gen) || gen <= 0 ||
                !long.TryParse(req.QueryString["after"], out var after) || after < 0 ||
                !Active(scope, gen) || !_db.IsCurrentScope(scope, gen))
            {
                WriteJson(res, 409, new { error = "Invalid scope or generation" });
                return;
            }
            var page = _db.ReadDeltaPage(scope, gen, after, 100);
            WriteJson(res, 200, page);
            return;
        }

        if (req.HttpMethod == "POST" && path == "/ack")
        {
            var doc = JsonSerializer.Deserialize<JsonElement>(body);
            var scope = doc.GetProperty("scope").GetString() ?? "";
            var ackedSeq = doc.GetProperty("ackedSeq").GetInt64();
            var generation = doc.GetProperty("generation").GetInt64();
            if (!Active(scope,generation) || !_db.AckDeviceCursor(pairedDev.DeviceId, scope, ackedSeq, generation))
            {
                WriteJson(res, 409, new { acked = false });
                return;
            }
            WriteJson(res, 200, new { acked = true, scope, generation, ackedSeq });
            return;
        }

        if (req.HttpMethod == "POST" && path == "/sync-now")
        {
            if (!_triggerSync())
            {
                WriteJson(res, 503, new { triggered = false, error = "Drive 同步尚未啟用" });
                return;
            }
            WriteJson(res, 202, new { triggered = true });
            return;
        }

        WriteJson(res, 404, new { error = "Not found" });
    }

    private static void WriteJson(LocalResponse res, int status, object payload)
    {
        res.StatusCode = status;
        res.Body = JsonSerializer.SerializeToUtf8Bytes(payload, JsonSerializerOptions.Web);
    }
}
