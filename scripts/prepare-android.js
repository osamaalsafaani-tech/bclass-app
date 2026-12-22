// Prepares www/ bundle for Capacitor and patches AndroidManifest.xml with Background GPS + Camera permissions
const fs = require('fs');
const path = require('path');

const mode = process.argv[2] || 'www';
const root = process.cwd();
const wwwDir = path.join(root, 'www');

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const item of fs.readdirSync(src)) {
      copyRecursive(path.join(src, item), path.join(dest, item));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

if (mode === 'www') {
  fs.rmSync(wwwDir, { recursive: true, force: true });
  fs.mkdirSync(wwwDir, { recursive: true });

  const filesToCopy = [
    'index.html',
    'admin.html',
    'manifest.json',
    'sw.js',
    'products-data.js',
    'routes-data.js'
  ];
  const dirsToCopy = ['assets', 'css', 'i18n', 'js'];

  filesToCopy.forEach(f => {
    if (fs.existsSync(path.join(root, f))) {
      fs.copyFileSync(path.join(root, f), path.join(wwwDir, f));
    }
  });
  dirsToCopy.forEach(d => copyRecursive(path.join(root, d), path.join(wwwDir, d)));
  console.log('Prepared www/ successfully!');
}

if (mode === 'patch') {
  const manifestPath = path.join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
  if (fs.existsSync(manifestPath)) {
    let xml = fs.readFileSync(manifestPath, 'utf8');
    const perms = [
      'android.permission.INTERNET',
      'android.permission.CAMERA',
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_LOCATION',
      'android.permission.POST_NOTIFICATIONS',
      'android.permission.WAKE_LOCK'
    ];
    const missing = perms
      .filter(p => !xml.includes(p))
      .map(p => `    <uses-permission android:name="${p}" />`)
      .join('\n');

    if (missing) {
      xml = xml.replace('<application', `${missing}\n\n    <application`);
    }
    if (!xml.includes('default_notification_channel_id')) {
      xml = xml.replace(
        '</application>',
        `        <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="routeplan_chime_v3" />\n    </application>`
      );
    }
    fs.writeFileSync(manifestPath, xml, 'utf8');
    console.log('Patched AndroidManifest.xml with Background Location, Push & Camera permissions!');
  }

  // Copy Firebase google-services.json into android/app/ for FCM Push Notifications
  const gsSrc = path.join(root, 'google-services.json');
  const gsDst = path.join(root, 'android', 'app', 'google-services.json');
  if (fs.existsSync(gsSrc) && fs.existsSync(path.dirname(gsDst))) {
    fs.copyFileSync(gsSrc, gsDst);
    console.log('Copied google-services.json to android/app/google-services.json!');
  }

  // Copy official Route Plan custom notification chime (#3) into android/app/src/main/res/raw/
  const sndSrc = path.join(root, 'assets', 'sounds', 'routeplan_alert.wav');
  const rawDir = path.join(root, 'android', 'app', 'src', 'main', 'res', 'raw');
  if (fs.existsSync(sndSrc) && fs.existsSync(path.dirname(rawDir))) {
    fs.mkdirSync(rawDir, { recursive: true });
    fs.copyFileSync(sndSrc, path.join(rawDir, 'routeplan_alert.wav'));
    console.log('Copied routeplan_alert.wav to android/app/src/main/res/raw/!');
  }

  // Enable native Android WebView pinch-to-zoom on MainActivity.java (for future APK builds)
  const appJavaRoot = path.join(root, 'android', 'app', 'src', 'main', 'java');
  function findMainActivity(dir) {
    if (!fs.existsSync(dir)) return null;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const hit = findMainActivity(full);
        if (hit) return hit;
      } else if (entry.name === 'MainActivity.java') {
        return full;
      }
    }
    return null;
  }
  const mainActPath = findMainActivity(appJavaRoot);
  if (mainActPath) {
    let java = fs.readFileSync(mainActPath, 'utf8');
    if (!java.includes('setBuiltInZoomControls')) {
      java = java.replace(
        'import com.getcapacitor.BridgeActivity;',
        'import android.os.Bundle;\nimport android.webkit.WebSettings;\nimport com.getcapacitor.BridgeActivity;'
      );
      java = java.replace(
        /public class MainActivity extends BridgeActivity\s*\{/,
        `public class MainActivity extends BridgeActivity {\n    @Override\n    public void onCreate(Bundle savedInstanceState) {\n        super.onCreate(savedInstanceState);\n        if (getBridge() != null && getBridge().getWebView() != null) {\n            WebSettings s = getBridge().getWebView().getSettings();\n            s.setSupportZoom(true);\n            s.setBuiltInZoomControls(true);\n            s.setDisplayZoomControls(false);\n        }\n    }`
      );
      fs.writeFileSync(mainActPath, java, 'utf8');
      console.log('Enabled native WebView pinch-to-zoom in MainActivity.java!');
    }
  }

  // Copy official company logo PNG (with adaptive safe-zone padding so Android NEVER crops it!)
  const srcIcon = path.join(root, 'assets', 'icon-512.png');
  const srcFg = path.join(root, 'assets', 'icon-adaptive-foreground.png');
  const resDir = path.join(root, 'android', 'app', 'src', 'main', 'res');
  if (fs.existsSync(srcIcon) && fs.existsSync(resDir)) {
    for (const dir of fs.readdirSync(resDir)) {
      if (dir.startsWith('mipmap-')) {
        const mipDir = path.join(resDir, dir);
        ['ic_launcher.png', 'ic_launcher_round.png'].forEach(iconName => {
          const target = path.join(mipDir, iconName);
          if (fs.existsSync(target)) fs.copyFileSync(srcIcon, target);
        });
        const fgTarget = path.join(mipDir, 'ic_launcher_foreground.png');
        if (fs.existsSync(fgTarget)) {
          fs.copyFileSync(fs.existsSync(srcFg) ? srcFg : srcIcon, fgTarget);
        }
      }
    }
    const bgXml = path.join(resDir, 'values', 'ic_launcher_background.xml');
    if (fs.existsSync(bgXml)) {
      fs.writeFileSync(
        bgXml,
        `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#FFFFFF</color>\n</resources>\n`,
        'utf8'
      );
    }
    console.log('Applied uncropped adaptive-safe official company logo + Google pin to Android launcher icons!');
  }
}
