using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace MedAtlas.WindowsSync.Core;

public sealed class SyncDatabase : IDisposable
{
    private readonly SqliteConnection _conn;

    public SyncDatabase(string dbPath)
    {
        var dir = Path.GetDirectoryName(dbPath);
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        _conn = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = dbPath, Pooling = false }.ToString());
        _conn.Open();
        InitSchema();
    }

    private void InitSchema()
    {
        using var cmd = _conn.CreateCommand();
        cmd.CommandText = """
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS scope_state (
                scope_key TEXT PRIMARY KEY,
                account_key TEXT NOT NULL,
                root_folder_id TEXT NOT NULL,
                generation INTEGER NOT NULL,
                drive_start_page_token TEXT,
                last_sync_at TEXT
            );
            CREATE TABLE IF NOT EXISTS paired_devices (
                device_id TEXT PRIMARY KEY,
                origin TEXT NOT NULL,
                public_key_spki TEXT NOT NULL,
                fingerprint TEXT NOT NULL,
                created_at TEXT NOT NULL,
                revoked INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS device_cursors (
                device_id TEXT NOT NULL,
                scope_key TEXT NOT NULL,
                last_acked_seq INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (device_id, scope_key)
            );
            CREATE TABLE IF NOT EXISTS delta_events (
                seq INTEGER PRIMARY KEY AUTOINCREMENT,
                schema_version INTEGER NOT NULL,
                scope_key TEXT NOT NULL,
                generation INTEGER NOT NULL,
                batch_id TEXT NOT NULL,
                op TEXT NOT NULL,
                material_id TEXT NOT NULL,
                target_drive_id TEXT NOT NULL,
                version TEXT NOT NULL,
                sha256 TEXT NOT NULL,
                source_path TEXT NOT NULL,
                file_name TEXT NOT NULL,
                mime_type TEXT NOT NULL,
                primary_course_id TEXT NOT NULL,
                course_ids_json TEXT NOT NULL,
                course_label TEXT NOT NULL,
                is_lab INTEGER NOT NULL,
                can_download INTEGER NOT NULL,
                size_bytes INTEGER NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS applied_delta_events (
                scope_key TEXT NOT NULL, generation INTEGER NOT NULL, batch_id TEXT NOT NULL,
                op TEXT NOT NULL, material_id TEXT NOT NULL, target_id TEXT NOT NULL, version TEXT NOT NULL,
                hash TEXT NOT NULL,
                PRIMARY KEY (scope_key,generation,batch_id,op,material_id,target_id,version,hash)
            );
            INSERT OR IGNORE INTO applied_delta_events
                SELECT scope_key,generation,batch_id,op,material_id,target_drive_id,version,sha256
                FROM delta_events;
            CREATE TABLE IF NOT EXISTS device_acks_v2 (
                device_id TEXT NOT NULL, scope_key TEXT NOT NULL, generation INTEGER NOT NULL,
                last_acked_seq INTEGER NOT NULL, PRIMARY KEY(device_id,scope_key,generation)
            );
            CREATE INDEX IF NOT EXISTS idx_delta_scope_seq ON delta_events(scope_key, generation, seq);
            """;
        cmd.ExecuteNonQuery();
    }

    public void UpsertPairedDevice(PairedDeviceRecord device)
    {
        using var cmd = _conn.CreateCommand();
        cmd.CommandText = """
            INSERT INTO paired_devices(device_id, origin, public_key_spki, fingerprint, created_at, revoked)
            VALUES ($id, $origin, $pk, $fp, $at, $rev)
            ON CONFLICT(device_id) DO UPDATE SET
                origin = excluded.origin,
                public_key_spki = excluded.public_key_spki,
                fingerprint = excluded.fingerprint,
                revoked = excluded.revoked;
            """;
        cmd.Parameters.AddWithValue("$id", device.DeviceId);
        cmd.Parameters.AddWithValue("$origin", device.Origin);
        cmd.Parameters.AddWithValue("$pk", device.PublicKeySpkiBase64);
        cmd.Parameters.AddWithValue("$fp", device.Fingerprint);
        cmd.Parameters.AddWithValue("$at", device.CreatedAt);
        cmd.Parameters.AddWithValue("$rev", device.Revoked ? 1 : 0);
        cmd.ExecuteNonQuery();
    }

    public PairedDeviceRecord? GetPairedDevice(string deviceId)
    {
        using var cmd = _conn.CreateCommand();
        cmd.CommandText = "SELECT device_id, origin, public_key_spki, fingerprint, created_at, revoked FROM paired_devices WHERE device_id = $id";
        cmd.Parameters.AddWithValue("$id", deviceId);
        using var r = cmd.ExecuteReader();
        if (!r.Read()) return null;
        return new PairedDeviceRecord(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetString(4), r.GetInt32(5) == 1);
    }

    public void RevokeAll(){
        using var cmd=_conn.CreateCommand();
        cmd.CommandText="UPDATE paired_devices SET revoked=1";
        cmd.ExecuteNonQuery();
    }

    public void RevokeDevice(string deviceId)
    {
        using var cmd = _conn.CreateCommand();
        cmd.CommandText = "UPDATE paired_devices SET revoked = 1 WHERE device_id = $id";
        cmd.Parameters.AddWithValue("$id", deviceId);
        cmd.ExecuteNonQuery();
    }

    public string? ReadDriveState(DriveBoundary cfg)
    {
        using var cmd=_conn.CreateCommand();
        cmd.CommandText="SELECT drive_start_page_token FROM scope_state WHERE scope_key=$s AND generation=$g";
        cmd.Parameters.AddWithValue("$s",cfg.Scope);
        cmd.Parameters.AddWithValue("$g",cfg.Generation);
        return cmd.ExecuteScalar() as string;
    }

    public void CommitDeltaBatch(
        string scopeKey,
        string accountKey,
        string rootFolderId,
        long generation,
        string? newDrivePageToken,
        IEnumerable<DeltaEvent> events)
    {
        using var tx = _conn.BeginTransaction();
        using (var scopeCmd = _conn.CreateCommand())
        {
            scopeCmd.Transaction = tx;
            scopeCmd.CommandText = """
                INSERT INTO scope_state(scope_key, account_key, root_folder_id, generation, drive_start_page_token, last_sync_at)
                VALUES ($sk, $ak, $rf, $gen, $tok, $at)
                ON CONFLICT(scope_key) DO UPDATE SET
                    generation = excluded.generation,
                    drive_start_page_token = CASE WHEN excluded.generation <> scope_state.generation
                        THEN excluded.drive_start_page_token
                        ELSE COALESCE(excluded.drive_start_page_token, scope_state.drive_start_page_token) END,
                    last_sync_at = excluded.last_sync_at
                WHERE scope_state.account_key = excluded.account_key
                  AND scope_state.root_folder_id = excluded.root_folder_id
                  AND scope_state.generation <= excluded.generation;
                """;
            scopeCmd.Parameters.AddWithValue("$sk", scopeKey);
            scopeCmd.Parameters.AddWithValue("$ak", accountKey);
            scopeCmd.Parameters.AddWithValue("$rf", rootFolderId);
            scopeCmd.Parameters.AddWithValue("$gen", generation);
            scopeCmd.Parameters.AddWithValue("$tok", (object?)newDrivePageToken ?? DBNull.Value);
            scopeCmd.Parameters.AddWithValue("$at", DateTimeOffset.UtcNow.ToString("O"));
            if (scopeCmd.ExecuteNonQuery() != 1)
                throw new InvalidOperationException("帳號、根目錄或同步世代不符。");
        }

        foreach (var ev in events)
        {
            if (ev.Scope != scopeKey || ev.Generation != generation || string.IsNullOrWhiteSpace(ev.BatchId))
                throw new InvalidOperationException("事件與同步範圍不符。");
            using var marker = _conn.CreateCommand();
            marker.Transaction = tx;
            marker.CommandText = """
                INSERT INTO applied_delta_events
                  (scope_key,generation,batch_id,op,material_id,target_id,version,hash)
                VALUES ($scope,$generation,$batch,$op,$material,$target,$version,$hash)
                ON CONFLICT DO NOTHING;
                """;
            marker.Parameters.AddWithValue("$scope", scopeKey);
            marker.Parameters.AddWithValue("$generation", generation);
            marker.Parameters.AddWithValue("$batch", ev.BatchId);
            marker.Parameters.AddWithValue("$op", ev.Op);
            marker.Parameters.AddWithValue("$material", ev.MaterialId);
            marker.Parameters.AddWithValue("$target", ev.TargetDriveId);
            marker.Parameters.AddWithValue("$version", ev.Version);
            marker.Parameters.AddWithValue("$hash", ev.Sha256);
            if (marker.ExecuteNonQuery() == 0) continue;
            using var evCmd = _conn.CreateCommand();
            evCmd.Transaction = tx;
            evCmd.CommandText = """
                INSERT INTO delta_events(
                    schema_version, scope_key, generation, batch_id, op, material_id,
                    target_drive_id, version, sha256, source_path, file_name, mime_type,
                    primary_course_id, course_ids_json, course_label, is_lab, can_download, size_bytes, created_at
                ) VALUES (
                    $sv, $sk, $gen, $bid, $op, $mid,
                    $tid, $ver, $sha, $sp, $fn, $mt,
                    $pc, $cids, $cl, $lab, $dl, $sz, $at
                );
                """;
            evCmd.Parameters.AddWithValue("$sv", ev.SchemaVersion);
            evCmd.Parameters.AddWithValue("$sk", scopeKey);
            evCmd.Parameters.AddWithValue("$gen", generation);
            evCmd.Parameters.AddWithValue("$bid", ev.BatchId);
            evCmd.Parameters.AddWithValue("$op", ev.Op);
            evCmd.Parameters.AddWithValue("$mid", ev.MaterialId);
            evCmd.Parameters.AddWithValue("$tid", ev.TargetDriveId);
            evCmd.Parameters.AddWithValue("$ver", ev.Version);
            evCmd.Parameters.AddWithValue("$sha", ev.Sha256);
            evCmd.Parameters.AddWithValue("$sp", ev.SourcePath);
            evCmd.Parameters.AddWithValue("$fn", ev.FileName);
            evCmd.Parameters.AddWithValue("$mt", ev.MimeType);
            evCmd.Parameters.AddWithValue("$pc", ev.PrimaryCourseId);
            evCmd.Parameters.AddWithValue("$cids", JsonSerializer.Serialize(ev.CourseIds));
            evCmd.Parameters.AddWithValue("$cl", ev.CourseLabel);
            evCmd.Parameters.AddWithValue("$lab", ev.IsLab ? 1 : 0);
            evCmd.Parameters.AddWithValue("$dl", ev.CanDownload ? 1 : 0);
            evCmd.Parameters.AddWithValue("$sz", ev.SizeBytes);
            evCmd.Parameters.AddWithValue("$at", ev.CreatedAt);
            evCmd.ExecuteNonQuery();
        }

        tx.Commit();
    }

    public DeltaPageResponse ReadDeltaPage(string scopeKey, long generation, long afterSeq, int limit = 100)
    {
        var list = new List<DeltaEvent>();
        using var cmd = _conn.CreateCommand();
        cmd.CommandText = """
            SELECT seq, schema_version, scope_key, generation, batch_id, op, material_id,
                   target_drive_id, version, sha256, source_path, file_name, mime_type,
                   primary_course_id, course_ids_json, course_label, is_lab, can_download, size_bytes, created_at
            FROM delta_events
            WHERE scope_key = $sk AND generation = $gen AND seq > $after
            ORDER BY seq ASC
            LIMIT $lim;
            """;
        cmd.Parameters.AddWithValue("$sk", scopeKey);
        cmd.Parameters.AddWithValue("$gen", generation);
        cmd.Parameters.AddWithValue("$after", afterSeq);
        cmd.Parameters.AddWithValue("$lim", limit + 1);

        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            var seq = r.GetInt64(0);
            var cids = JsonSerializer.Deserialize<string[]>(r.GetString(14)) ?? Array.Empty<string>();
            list.Add(new DeltaEvent(
                r.GetInt32(1),
                r.GetString(2),
                r.GetInt64(3),
                r.GetString(4),
                seq,
                seq.ToString(),
                r.GetString(5),
                r.GetString(6),
                r.GetString(7),
                r.GetString(8),
                r.GetString(9),
                r.GetString(10),
                r.GetString(11),
                r.GetString(12),
                r.GetString(13),
                cids,
                r.GetString(15),
                r.GetInt32(16) == 1,
                r.GetInt32(17) == 1,
                r.GetInt64(18),
                r.GetString(19)));
        }

        var hasMore = list.Count > limit;
        if (hasMore) list.RemoveAt(list.Count - 1);
        var nextCursor = list.Count > 0 ? list[^1].Cursor : afterSeq.ToString();
        return new DeltaPageResponse(1, scopeKey, generation, afterSeq.ToString(), nextCursor, hasMore, list);
    }

    public bool IsCurrentScope(string scopeKey, long generation)
    {
        using var cmd = _conn.CreateCommand();
        cmd.CommandText = "SELECT 1 FROM scope_state WHERE scope_key=$sk AND generation=$gen";
        cmd.Parameters.AddWithValue("$sk", scopeKey);
        cmd.Parameters.AddWithValue("$gen", generation);
        return cmd.ExecuteScalar() != null;
    }

    public bool AckDeviceCursor(string deviceId, string scopeKey, long ackedSeq, long generation = 1)
    {
        using var cmd = _conn.CreateCommand();
        cmd.CommandText = """
            INSERT INTO device_acks_v2(device_id,scope_key,generation,last_acked_seq)
            SELECT $did,$sk,$gen,$seq
            WHERE EXISTS (SELECT 1 FROM scope_state WHERE scope_key=$sk AND generation=$gen)
              AND EXISTS (SELECT 1 FROM delta_events WHERE scope_key=$sk AND generation=$gen AND seq=$seq)
            ON CONFLICT(device_id,scope_key,generation) DO UPDATE SET
              last_acked_seq=MAX(device_acks_v2.last_acked_seq,excluded.last_acked_seq);
            """;
        cmd.Parameters.AddWithValue("$did", deviceId);
        cmd.Parameters.AddWithValue("$sk", scopeKey);
        cmd.Parameters.AddWithValue("$gen", generation);
        cmd.Parameters.AddWithValue("$seq", ackedSeq);
        return cmd.ExecuteNonQuery() == 1;
    }

    public long GetDeviceCursor(string deviceId, string scopeKey, long generation = 1)
    {
        using var cmd = _conn.CreateCommand();
        cmd.CommandText = "SELECT last_acked_seq FROM device_acks_v2 WHERE device_id=$did AND scope_key=$sk AND generation=$gen";
        cmd.Parameters.AddWithValue("$did", deviceId);
        cmd.Parameters.AddWithValue("$sk", scopeKey);
        cmd.Parameters.AddWithValue("$gen", generation);
        return cmd.ExecuteScalar() is long l ? l : 0;
    }

    public int CountDeltaEvents(string scopeKey)
    {
        using var cmd = _conn.CreateCommand();
        cmd.CommandText = "SELECT COUNT(*) FROM delta_events WHERE scope_key = $sk";
        cmd.Parameters.AddWithValue("$sk", scopeKey);
        return Convert.ToInt32(cmd.ExecuteScalar());
    }

    public void Dispose() => _conn.Dispose();
}
