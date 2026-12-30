#!/bin/sh
# Builds the site and runs its headless-browser smoke test inside a Debian bookworm container
# with the repository at /w. Node, Playwright and Chromium are kept under /w/target/site-test,
# never in the repository. Screenshots go to $OHI_SITE_SHOTS (default /w/site/_shots).
#
#   sh site/test/container.sh
set -eu
cache=/w/target/site-test
node_version=v22.12.0
mkdir -p "$cache"

if [ ! -x "$cache/node/bin/node" ]; then
  curl -fsSL "https://nodejs.org/dist/$node_version/node-$node_version-linux-x64.tar.xz" \
    | tar -xJ -C "$cache"
  rm -rf "$cache/node" && mv "$cache/node-$node_version-linux-x64" "$cache/node"
fi
export PATH="$cache/node/bin:$PATH"
export npm_config_cache="$cache/npm-cache" npm_config_update_notifier=false
export npm_config_fund=false npm_config_audit=false

cd /w
node --max-old-space-size=256 site/build.js

# Chromium and the libraries it needs; apt's downloads are kept between runs when the cargo
# registry is mounted.
if [ -d /usr/local/cargo/registry ]; then
  mkdir -p /usr/local/cargo/registry/apt-archives
  echo 'Dir::Cache::Archives "/usr/local/cargo/registry/apt-archives";' > /etc/apt/apt.conf.d/90keep
fi
export PLAYWRIGHT_BROWSERS_PATH="$cache/browsers"
if [ ! -d "$cache/pw/node_modules/playwright" ]; then
  mkdir -p "$cache/pw"
  (cd "$cache/pw" && npm init -y >/dev/null && npm install --no-progress playwright@1.66.1)
fi
export NODE_PATH="$cache/pw/node_modules"
"$cache/pw/node_modules/.bin/playwright" install-deps chromium >/dev/null 2>&1
"$cache/pw/node_modules/.bin/playwright" install chromium >/dev/null
export OHI_SITE_SHOTS="${OHI_SITE_SHOTS:-/w/site/_shots}"
timeout 600 node --max-old-space-size=512 --test --test-concurrency=1 --test-timeout=240000 \
  site/test/*.test.mjs
