// 실제 Unity 참조 어셈블리로 프로젝트 C# 을 컴파일만 해 본다(실행 없음). 사용: dotnet UnityCheck.dll <in.json> <out.json> <UnityEditorDataDir> [extraRefDir...]
// in.json = { "files": { "Assets/Scripts/A.cs": "본문", ... } }   out.json = { "ok": bool, "errors": [ { "file", "line", "col", "id", "msg" } ] }
using System.Text.Json.Nodes;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;

static class P
{
    static bool Managed(string p) { try { System.Reflection.AssemblyName.GetAssemblyName(p); return true; } catch { return false; } }
    static int Main(string[] a)
    {
        System.Globalization.CultureInfo.CurrentUICulture = new System.Globalization.CultureInfo("en-US");
        var files = JsonNode.Parse(File.ReadAllText(a[0]))["files"].AsObject();
        string data = a[2];
        var refs = new List<MetadataReference>();
        var dirs = new List<string> { Path.Combine(data, "Managed", "UnityEngine") };
        for (int i = 3; i < a.Length; i++) dirs.Add(a[i]);
        foreach (var d in dirs) if (Directory.Exists(d)) foreach (var f in Directory.GetFiles(d, "*.dll")) if (Managed(f)) refs.Add(MetadataReference.CreateFromFile(f));
        var ns = Path.Combine(data, "NetStandard", "ref", "2.1.0");
        if (Directory.Exists(ns)) foreach (var f in Directory.GetFiles(ns, "*.dll")) if (Managed(f)) refs.Add(MetadataReference.CreateFromFile(f));
        var trees = files.Select(kv => CSharpSyntaxTree.ParseText((string)kv.Value, new CSharpParseOptions(LanguageVersion.Latest), path: kv.Key)).ToList();
        var comp = CSharpCompilation.Create("check", trees, refs, new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary).WithNullableContextOptions(NullableContextOptions.Disable));
        var errs = comp.GetDiagnostics().Where(d => d.Severity == DiagnosticSeverity.Error).Take(20).ToList();
        var arr = new JsonArray();
        foreach (var d in errs) { var pos = d.Location.GetLineSpan(); arr.Add(new JsonObject { ["file"] = Path.GetFileName(pos.Path), ["line"] = pos.StartLinePosition.Line + 1, ["col"] = pos.StartLinePosition.Character + 1, ["id"] = d.Id, ["msg"] = d.GetMessage() }); }
        File.WriteAllText(a[1], new JsonObject { ["ok"] = errs.Count == 0, ["errors"] = arr }.ToJsonString());
        return 0;
    }
}
