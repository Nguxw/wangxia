#!/bin/zsh
# 重搭场景并烘焙光照（约一分半钟）。会短暂打开一个编辑器窗口，自己关掉。
cd "${0:h}/.."
godot --headless --path . --script res://tools/build.gd 2>&1 | grep -E 'ERROR|SCRIPT|rror:|搭好' | head -20
[[ "$1" == nobake ]] || perl -e 'alarm 900; exec @ARGV' godot --editor --path . --language en --resolution 1280x720 -- bake 2>&1 | grep -E '烘焙|SCRIPT'
