using System.Security.Cryptography;
using System.Text;
using MedAtlas.WindowsSync.Core;
using Xunit;

namespace MedAtlas.WindowsSync.Tests;

public class Stage125CoreTests
{
    [Fact]
    public async Task PreviewRequiresLocalApprovalAndDoesNotReportFakeDriveSync()
    {
        using var db = new SyncDatabase(":memory:");
        var sec = new PairingAndSecurity();
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var spki = Convert.ToBase64String(key.ExportSubjectPublicKeyInfo());
        bool allow = false;
        var api = new LoopbackServer(11436, sec, db,
            () => new SyncStatusSummary("test", "127.0.0.1", 11436, false, false, null, null,
                1, null, null, null, 0, 0, 10), () => false, _ => Task.FromResult(allow));
        var headers = new System.Collections.Specialized.NameValueCollection {
            ["Origin"] = PairingAndSecurity.OfficialOrigin, ["Host"] = "127.0.0.1:11436" };
        LocalRequest PairRequest() => new("POST", "/pair", headers, new(),
            System.Text.Json.JsonSerializer.Serialize(new {
                pairingCode = sec.StartPairingSession(), deviceId = "test", publicKeySpkiBase64 = spki }));
        Assert.Equal(403, (await api.DispatchAsync(PairRequest())).StatusCode);
        Assert.Null(db.GetPairedDevice("test"));
        allow = true;
        Assert.Equal(200, (await api.DispatchAsync(PairRequest())).StatusCode);
        Assert.NotNull(db.GetPairedDevice("test"));
        var nonce = Guid.NewGuid().ToString();
        var timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var payload = Encoding.UTF8.GetBytes($"POST\n/sync-now\n\n{timestamp}\n{nonce}");
        headers["X-MedAtlas-Device-Id"] = "test";
        headers["X-MedAtlas-Timestamp"] = timestamp.ToString();
        headers["X-MedAtlas-Nonce"] = nonce;
        headers["X-MedAtlas-Signature"] = Convert.ToBase64String(key.SignData(payload,
            HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation));
        var sync = new LocalRequest("POST", "/sync-now", headers, new(), "");
        Assert.Equal(503, (await api.DispatchAsync(sync)).StatusCode);
        Assert.Equal(401, (await api.DispatchAsync(sync)).StatusCode);
    }

    [Theory]
    [InlineData("考古共筆彙整/INF/病毒學講義.pdf", "病毒學講義.pdf", "INF", false)]
    [InlineData("考古共筆彙整/PUL/肺臟組織切片.pdf", "肺臟切片.pdf", "PUL", true)]
    [InlineData("考古共筆彙整/大二下/神經解剖學/跑台重點.pdf", "跑台重點.pdf", "NEURO_ANATOMY_LAB", true)]
    [InlineData("考古共筆彙整/大三/藥理學/抗高血壓藥物.pdf", "抗高血壓藥物.pdf", "CUSTOM_藥理學", false)]
    public void CourseClassifier_DisambiguatesAndDiscoversNewCourses(
        string folderPath, string fileName, string expectedPrimary, bool expectedLab)
    {
        var res = CourseClassifier.Classify(folderPath, fileName);
        Assert.Equal(expectedPrimary, res.PrimaryCourseId);
        Assert.Equal(expectedLab, res.IsLab);
        Assert.False(res.IsUnclassified);
    }

    [Fact]
    public void PairingAndSecurity_EnforcesOriginSingleUseAndEcdsaSignature()
    {
        var sec = new PairingAndSecurity();
        Assert.True(sec.IsAllowedOrigin("https://berton-la.github.io"));
        Assert.False(sec.IsAllowedOrigin("https://evil.example.com"));
        Assert.False(sec.IsAllowedOrigin("*"));
        Assert.False(sec.IsAllowedOrigin("null"));

        var code = sec.StartPairingSession(TimeSpan.FromMinutes(5));
        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var spki = Convert.ToBase64String(ecdsa.ExportSubjectPublicKeyInfo());

        Assert.True(sec.TryCompletePairing(code, "https://berton-la.github.io", "dev-1", spki, out var dev, out _));
        Assert.NotNull(dev);
        // Single-use: second attempt with same code fails
        Assert.False(sec.TryCompletePairing(code, "https://berton-la.github.io", "dev-2", spki, out _, out _));

        // Signed request succeeds once, replay fails
        var ts = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var nonce = "nonce-123";
        var payload = Encoding.UTF8.GetBytes($"GET\n/delta\n{ts}\n{nonce}");
        var sig = Convert.ToBase64String(ecdsa.SignData(payload, HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation));

        Assert.True(sec.VerifySignedRequest(dev!, nonce, ts, "GET", "/delta", sig, out _));
        Assert.False(sec.VerifySignedRequest(dev!, nonce, ts, "GET", "/delta", sig, out _)); // replay blocked
    }

    [Fact]
    public void SyncDatabase_CommitsDeltaAndTracksPerDeviceAck()
    {
        var dbPath = Path.Combine(Path.GetTempPath(), $"medatlas_test_{Guid.NewGuid():N}.db");
        try
        {
            using var db = new SyncDatabase(dbPath);
            var ev = new DeltaEvent(
                1, "acct_1::root_1", 1, "batch_1", 0, "0", "upsert",
                "mat_1", "drive_1", "v1", "abc123", "大體實驗/講義.pdf", "講義.pdf",
                "application/pdf", "GROSS_ANATOMY_LAB", new[] { "GROSS_ANATOMY_LAB" },
                "大體解剖學實驗", true, true, 1024, DateTimeOffset.UtcNow.ToString("O"));

            db.CommitDeltaBatch("acct_1::root_1", "acct_1", "root_1", 1, "tok_2", new[] { ev });

            db.CommitDeltaBatch("acct_1::root_1", "acct_1", "root_1", 1, "tok_2", new[] { ev });
            Assert.Equal(1, db.CountDeltaEvents(ev.Scope));
            Assert.Throws<InvalidOperationException>(() =>
                db.CommitDeltaBatch(ev.Scope, "acct_1", "root_1", 1, "bad",
                    new[] { ev with { BatchId = "b2" }, ev with { Scope = "other" } }));
            Assert.Equal(1, db.CountDeltaEvents(ev.Scope));
            Assert.False(db.AckDeviceCursor("ipad_1", ev.Scope, 99));
            Assert.False(db.AckDeviceCursor("ipad_1", ev.Scope, 1, 2));

            var page = db.ReadDeltaPage("acct_1::root_1", 1, 0, 50);
            Assert.Single(page.Events);
            Assert.Equal("mat_1", page.Events[0].MaterialId);

            db.AckDeviceCursor("ipad_1", "acct_1::root_1", page.Events[0].Sequence);
            Assert.Equal(1, db.GetDeviceCursor("ipad_1", "acct_1::root_1"));

            var afterAck = db.ReadDeltaPage("acct_1::root_1", 1, 1, 50);
            Assert.Empty(afterAck.Events);
            db.CommitDeltaBatch(ev.Scope, "acct_1", "root_1", 2, null, new[] { ev with { Generation = 2 } });
            Assert.False(db.AckDeviceCursor("ipad_1", ev.Scope, 1, 1));
            Assert.Equal(0, db.GetDeviceCursor("ipad_1", ev.Scope, 2));
            Assert.Throws<InvalidOperationException>(() =>
                db.CommitDeltaBatch(ev.Scope, "acct_1", "root_1", 1, "old", new[] { ev }));
        }
        finally
        {
            if (File.Exists(dbPath)) File.Delete(dbPath);
        }
    }
}
