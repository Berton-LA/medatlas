using System.Security.Cryptography;
using System.Text;

namespace MedAtlas.WindowsSync.Core;

// Optional local material source. Only a Windows folder picker can set this path.
public sealed partial class GoogleCatalog
{
    public static bool SafeRoot(string root,string cache){
        var path=Path.GetFullPath(root);
        if(path.StartsWith(@"\\")||Path.GetPathRoot(path)==path||!Directory.Exists(path))return false;
        if(Path.GetFullPath(cache).StartsWith(Path.TrimEndingDirectorySeparator(path)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))return false;
        for(DirectoryInfo? p=new(path);p!=null;p=p.Parent)if(p.Attributes.HasFlag(FileAttributes.ReparsePoint))return false;
        return true;
    }
    public static async Task<ShelfSnapshot> AddLocal(ShelfSnapshot shelf,string root,string dir,
        Func<string,byte[],CancellationToken,Task<string[]>> extract,CancellationToken ct)
    {
        var rows=shelf.Rows.ToList();
        int reused=shelf.Reused,failed=shelf.Failed,skipped=shelf.Skipped;
        if(!SafeRoot(root,dir))return shelf with{Failed=failed+1};
        Directory.CreateDirectory(dir);
        var options=new EnumerationOptions{RecurseSubdirectories=true,MaxRecursionDepth=24,IgnoreInaccessible=true,
            AttributesToSkip=FileAttributes.Hidden|FileAttributes.System|FileAttributes.ReparsePoint|FileAttributes.Offline|(FileAttributes)0x440000};
        var collected=new Dictionary<string,ShelfEntry>();
        foreach(var file in new DirectoryInfo(root).EnumerateFiles("*",options)){
            ct.ThrowIfCancellationRequested();
            var mime=file.Extension.ToLowerInvariant() switch {
                ".pdf"=>"application/pdf",".png"=>"image/png",".jpg" or ".jpeg"=>"image/jpeg",".webp"=>"image/webp",
                ".pptx"=>"application/vnd.openxmlformats-officedocument.presentationml.presentation",
                ".docx"=>"application/vnd.openxmlformats-officedocument.wordprocessingml.document",_=>""
            };
            if(mime==""||file.Length is <=0 or >Limit||file.Name.StartsWith("~$")||
               new DriveInfo(Path.GetPathRoot(dir)!).AvailableFreeSpace<1024L*1024*1024){skipped++;continue;}
            try{
                var relative="Windows/"+Path.GetRelativePath(root,file.FullName).Replace('\\','/');
                if(!SafeRoot(file.DirectoryName!,dir))throw new InvalidDataException();
                var stamp=file.LastWriteTimeUtc;
                await using var stream=new FileStream(file.FullName,FileMode.Open,FileAccess.Read,FileShare.Read);
                if(stream.Length!=file.Length)throw new InvalidDataException();
                var bytes=new byte[(int)file.Length];
                await stream.ReadExactlyAsync(bytes,ct);
                file.Refresh();
                if(!file.Exists||file.LastWriteTimeUtc!=stamp||file.Length!=bytes.Length)throw new InvalidDataException();
                var hash=Digest(bytes);
                if(collected.TryGetValue(hash,out var original)){
                    collected[hash]=original with{Paths=original.Paths.Append(relative).ToArray()};continue;
                }
                var id="local_"+Digest(Encoding.UTF8.GetBytes(shelf.Scope+"|"+relative));
                var handle=Digest(Encoding.UTF8.GetBytes(shelf.Scope+"|"+shelf.Generation+"|"+id+"|"+hash));
                var path=Path.Combine(dir,hash);
                if(!File.Exists(path+".layout2.json")){
                    var pages=await extract(mime,bytes,ct).WaitAsync(TimeSpan.FromMinutes(2),ct);
                    Atomic(path+".layout2.json",System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(pages));
                }else reused++;
                if(!File.Exists(path+".bin")||Digest(await File.ReadAllBytesAsync(path+".bin",ct))!=hash)Atomic(path+".bin",bytes);
                collected[hash]=new(id,hash[..12],handle,hash,mime,[relative]);
            }catch(Exception)when(!ct.IsCancellationRequested){failed++;}
        }
        return shelf with{Rows=rows.Concat(collected.Values).ToArray(),Reused=reused,Failed=failed,Skipped=skipped};
    }
}
