namespace MedAtlas.WindowsSync.Core;

public sealed record SyncScope(string AccountKey, string RootFolderId, long Generation);

public sealed record CourseClassificationResult(
    string PrimaryCourseId,
    IReadOnlyList<string> CourseIds,
    string CourseLabel,
    bool IsLab,
    bool IsUnclassified,
    string MatchedRule);

public sealed record UserFolderCourseRule(
    string Id,
    string ScopeKey,
    string FolderPath,
    string CourseId,
    string CourseLabel,
    string UpdatedAt);

public sealed record DeltaEvent(
    int SchemaVersion,
    string Scope,
    long Generation,
    string BatchId,
    long Sequence,
    string Cursor,
    string Op, // "upsert" | "disable" | "revoke_scope"
    string MaterialId,
    string TargetDriveId,
    string Version,
    string Sha256,
    string SourcePath,
    string FileName,
    string MimeType,
    string PrimaryCourseId,
    IReadOnlyList<string> CourseIds,
    string CourseLabel,
    bool IsLab,
    bool CanDownload,
    long SizeBytes,
    string CreatedAt);

public sealed record DeltaPageResponse(
    int SchemaVersion,
    string Scope,
    long Generation,
    string Cursor,
    string NextCursor,
    bool HasMore,
    IReadOnlyList<DeltaEvent> Events);

public sealed record PairedDeviceRecord(
    string DeviceId,
    string Origin,
    string PublicKeySpkiBase64,
    string Fingerprint,
    string CreatedAt,
    bool Revoked);

public sealed record SyncStatusSummary(
    string HelperVersion,
    string BindAddress,
    int Port,
    bool IsPaused,
    bool IsSyncing,
    string? AccountKey,
    string? RootFolderId,
    long Generation,
    string? LastSyncAt,
    string? NextRetryAt,
    string? LastError,
    int TotalIndexedMaterials,
    int PendingDeltaEvents,
    long FreeDiskBytes);
