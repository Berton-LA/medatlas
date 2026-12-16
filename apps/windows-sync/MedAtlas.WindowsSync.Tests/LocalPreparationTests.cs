using MedAtlas.WindowsSync.Core;
using Xunit;

public sealed class LocalPreparationTests
{
    [Fact]
    public async Task ClosedBrowserScanThenReopenAndRescanWithoutDuplication()
    {
        var test=Directory.CreateTempSubdirectory("medatlas-offline-");
        var root=test.CreateSubdirectory("lessons").FullName;
        var cache=test.CreateSubdirectory("cache").FullName;
        int reads=0;
        Task<string[]> Index(string mime,byte[] bytes,CancellationToken token) {
            reads++;
            return Task.FromResult(new[]{"unit "+reads});
        }
        var initial=new ShelfSnapshot("isolated",7,Array.Empty<ShelfEntry>(),0,0,0);
        async Task<ShelfSnapshot> Scan() => await GoogleCatalog.AddLocal(initial,root,cache,Index,CancellationToken.None);
        try
        {
            Assert.Empty((await Scan()).Rows);
            string file=Path.Combine(root,"unit.pdf");
            await File.WriteAllBytesAsync(file,"%PDF-1.5\nunit\n%%EOF"u8.ToArray());
            // A pre-upgrade index for the very same bytes must not hide the correct line breaks.
            Directory.CreateDirectory(cache);
            var digest=Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(await File.ReadAllBytesAsync(file))).ToLowerInvariant();
            var legacy=Path.Combine(cache,digest+".json");
            await File.WriteAllTextAsync(legacy,"[\"onlyMHC\"]");
            var first=Assert.Single((await Scan()).Rows);
            File.Copy(file,Path.Combine(root,"unit-copy.pdf"));
            var reload=await Scan();
            var only=Assert.Single(reload.Rows);
            Assert.Equal(first.Hash,only.Hash);
            Assert.Equal(2,only.Paths.Length);
            Assert.Equal(2,reload.IndexFormat);
            Assert.Equal("[\"onlyMHC\"]",await File.ReadAllTextAsync(legacy));
            Assert.True(File.Exists(Path.Combine(cache,digest+".layout2.json")));
            Assert.Equal(1,reads);
            Assert.Equal(1,reload.Reused);
            await File.WriteAllBytesAsync(file,"%PDF-1.5\nrevision\n%%EOF"u8.ToArray());
            var revised=await Scan();
            Assert.Equal(2,revised.Rows.Length);
            Assert.Equal(2,reads);
            Assert.True(File.Exists(Path.Combine(cache,first.Hash+".bin")));
        }
        finally { test.Delete(recursive:true); }
    }
}
