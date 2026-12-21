#!/usr/bin/env bash
# Arquivos do Firebase de mentira, só para compilar no GitHub Actions. Os de verdade
# ficam fora do git (ver .gitignore) e entram nos builds de loja pelo EAS.
# Nunca sobrescreve um arquivo que já existe.
set -euo pipefail
cd "$(dirname "$0")/.."

json=android/app/google-services.json
plist=ios/Peguei/GoogleService-Info.plist

if [ ! -e "$json" ]; then
  cat > "$json" <<'JSON'
{
  "project_info": { "project_number": "000000000000", "project_id": "ci-stub", "storage_bucket": "ci-stub.invalid" },
  "client": [
    {
      "client_info": {
        "mobilesdk_app_id": "1:000000000000:android:0000000000000000",
        "android_client_info": { "package_name": "com.felipenunes.pegueiapp" }
      },
      "oauth_client": [],
      "api_key": [{ "current_key": "ci-stub" }],
      "services": {}
    }
  ],
  "configuration_version": "1"
}
JSON
  echo "ci-firebase-stubs: criado $json"
fi

if [ ! -e "$plist" ]; then
  cat > "$plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>API_KEY</key><string>ci-stub</string>
  <key>GCM_SENDER_ID</key><string>000000000000</string>
  <key>PROJECT_ID</key><string>ci-stub</string>
  <key>BUNDLE_ID</key><string>com.felipenunes.pegueiapp</string>
  <key>GOOGLE_APP_ID</key><string>1:000000000000:ios:0000000000000000</string>
</dict>
</plist>
PLIST
  echo "ci-firebase-stubs: criado $plist"
fi
