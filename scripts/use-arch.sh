#!/usr/bin/env bash
# Replaces the native library of sharp with the one of another processor, to make its installer on this machine.
# Only for GitHub: `npm ci` puts everything back. Usage: scripts/use-arch.sh darwin x64 arm64
set -euo pipefail
cd "$(dirname "$0")/.."
system=$1 from=$2 to=$3
for name in $(node -p "Object.keys(require('./node_modules/sharp/package.json').optionalDependencies).filter((n) => n.endsWith('-$system-$to')).join(' ')"); do
  version=$(node -p "require('./node_modules/sharp/package.json').optionalDependencies['$name']")
  archive=$(npm pack --silent "$name@$version")
  rm -rf "node_modules/$name"
  mkdir -p "node_modules/$name"
  tar -xzf "$archive" -C "node_modules/$name" --strip-components=1
  rm "$archive"
  echo "added $name@$version"
done
rm -rf node_modules/@img/sharp-"$system-$from" node_modules/@img/sharp-libvips-"$system-$from"
