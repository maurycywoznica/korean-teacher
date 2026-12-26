#!/bin/bash
# Środowisko pracy Korean Teacher w VS Code: skrót ~/KoreanTeacher, ikonka na pulpicie, start VS Code.
# Idempotentny — można odpalać wiele razy.
set -e
PROJ="$(cd "$(dirname "$0")/.." && pwd)"
CODE="/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"
WS="$HOME/Desktop/Korean Teacher.code-workspace"

ln -sfn "$PROJ" "$HOME/KoreanTeacher"   # krótka ścieżka: ~/KoreanTeacher

cat > "$WS" <<EOF
{
  "folders": [{ "name": "Korean Teacher", "path": "$PROJ" }],
  "settings": {
    "task.allowAutomaticTasks": "on",
    "files.exclude": { "node_modules": true, "**/.DS_Store": true }
  },
  "tasks": {
    "version": "2.0.0",
    "tasks": [
      {
        "label": "Serwer Korean Teacher (npm start)",
        "type": "shell",
        "command": "lsof -ti tcp:17321 >/dev/null && echo 'Serwer już działa: http://localhost:17321' || npm start",
        "options": { "cwd": "$PROJ" },
        "isBackground": true,
        "problemMatcher": [],
        "runOptions": { "runOn": "folderOpen" }
      },
      {
        "label": "Otwórz apkę w przeglądarce",
        "type": "shell",
        "command": "open http://localhost:17321",
        "problemMatcher": []
      }
    ]
  }
}
EOF

# `code` w terminalu (bez sudo, jeśli ~/.local/bin jest w PATH)
mkdir -p "$HOME/.local/bin" && ln -sfn "$CODE" "$HOME/.local/bin/code"

open -a "Visual Studio Code" "$WS"
echo "Gotowe: ikonka na pulpicie → $WS, projekt też pod ~/KoreanTeacher"
