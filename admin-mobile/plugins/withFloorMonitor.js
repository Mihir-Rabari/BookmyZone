const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
} = require("@expo/config-plugins");
const fs = require("fs");
const path = require("path");

const REQUIRED_PERMISSIONS = [
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING",
  "android.permission.RECEIVE_BOOT_COMPLETED",
  "android.permission.WAKE_LOCK",
];

const SERVICE_NAME = ".notifications.FloorMonitorService";
const RECEIVER_NAME = ".notifications.FloorMonitorBootReceiver";
const PACKAGE_IMPORT = "import com.bookmyzone.fast.notifications.FloorMonitorPackage";
const PACKAGE_ADD = "add(FloorMonitorPackage())";

function copyDirRecursive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function withFloorMonitorPermissionsAndComponents(config) {
  return withAndroidManifest(config, (mod) => {
    for (const permission of REQUIRED_PERMISSIONS) {
      AndroidConfig.Permissions.addPermission(mod.modResults, permission);
    }

    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);

    app.service = Array.isArray(app.service) ? app.service : [];
    const hasService = app.service.some((s) => s.$?.["android:name"] === SERVICE_NAME);
    if (!hasService) {
      app.service.push({
        $: {
          "android:name": SERVICE_NAME,
          "android:exported": "false",
          "android:foregroundServiceType": "remoteMessaging",
        },
      });
    }

    app.receiver = Array.isArray(app.receiver) ? app.receiver : [];
    const hasReceiver = app.receiver.some((r) => r.$?.["android:name"] === RECEIVER_NAME);
    if (!hasReceiver) {
      app.receiver.push({
        $: {
          "android:name": RECEIVER_NAME,
          "android:exported": "true",
        },
        "intent-filter": [
          {
            action: [
              { $: { "android:name": "android.intent.action.BOOT_COMPLETED" } },
              { $: { "android:name": "android.intent.action.MY_PACKAGE_REPLACED" } },
            ],
          },
        ],
      });
    }

    return mod;
  });
}

function withFloorMonitorFiles(config) {
  return withDangerousMod(config, [
    "android",
    async (mod) => {
      const sourceRoot = path.join(mod.modRequest.projectRoot, "plugins", "floor-monitor-android");
      const targetRoot = path.join(mod.modRequest.platformProjectRoot, "app", "src", "main");
      if (fs.existsSync(sourceRoot)) {
        copyDirRecursive(sourceRoot, targetRoot);
      }
      return mod;
    },
  ]);
}

function withFloorMonitorMainApplication(config) {
  return withMainApplication(config, (mod) => {
    let contents = mod.modResults.contents;

    if (!contents.includes(PACKAGE_IMPORT)) {
      const anchor = "import com.facebook.react.PackageList";
      if (contents.includes(anchor)) {
        contents = contents.replace(anchor, `${PACKAGE_IMPORT}\n${anchor}`);
      }
    }

    if (!contents.includes(PACKAGE_ADD)) {
      const applyAnchor = /PackageList\(this\)\.packages\.apply\s*\{/;
      if (applyAnchor.test(contents)) {
        contents = contents.replace(applyAnchor, (match) => `${match}\n          ${PACKAGE_ADD}`);
      }
    }

    mod.modResults.contents = contents;
    return mod;
  });
}

function withFloorMonitor(config) {
  config = withFloorMonitorPermissionsAndComponents(config);
  config = withFloorMonitorFiles(config);
  config = withFloorMonitorMainApplication(config);
  return config;
}

module.exports = withFloorMonitor;
