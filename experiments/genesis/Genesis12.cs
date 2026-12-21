using System;
using System.IO;
using UnityEngine;

public static class Genesis12
{
    static Transform Shape(string name, int width, int height, Color32 color, bool circle)
    {
        var tex = new Texture2D(width, height, TextureFormat.RGBA32, false);
        tex.filterMode = FilterMode.Point;
        for (int y = 0; y < height; ++y)
            for (int x = 0; x < width; ++x)
                tex.SetPixel(x,y, circle && (x-10)*(x-10)+(y-10)*(y-10)>100
                    ? Color.clear : (Color)color);
        tex.Apply();
        var sprite = new GameObject(name).AddComponent<SpriteRenderer>();
        sprite.sprite = Sprite.Create(tex, new Rect(0,0,width,height), Vector2.zero, 1, 0, SpriteMeshType.FullRect);
        return sprite.transform;
    }

    public static void Capture()
    {
        var output = Path.Combine(Application.dataPath, "..", "frames");
        Directory.CreateDirectory(output);
        var camera = new GameObject("Capture").AddComponent<Camera>();
        camera.orthographic = true;
        camera.orthographicSize = 90;
        camera.transform.position = new Vector3(160,90,-10);
        camera.clearFlags = CameraClearFlags.SolidColor;
        camera.backgroundColor = new Color32(12,20,36,255);
        camera.allowHDR = false;
        camera.targetTexture = new RenderTexture(320,180,24);
        var image = new Texture2D(320,180,TextureFormat.RGB24,false);
        Shape("Wall",6,115,new Color32(255,171,84,255),false).position = new Vector3(282,28,0);
        var ball = Shape("Ball",21,21,new Color32(41,225,235,255),true);
        for (int t=0; t<60; ++t)
        {
            int x = 282 - 10 - Math.Abs(t-30)*5;
            ball.position = new Vector3(x-10,79,-1);
            camera.Render();
            RenderTexture.active = camera.targetTexture;
            image.ReadPixels(new Rect(0,0,320,180),0,0);
            image.Apply();
            File.WriteAllBytes(Path.Combine(output,t.ToString("000")+".png"),image.EncodeToPNG());
        }
        RenderTexture.active = null;
        Debug.Log("Genesis12 captured 60");
    }
}
