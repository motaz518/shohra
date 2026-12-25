#!/usr/bin/env bash
# Replace the placeholder domain (shohra.com) with the real one in all public/SEO files.
# Usage: bash deploy/set-domain.sh your-domain.com
set -euo pipefail

if [ $# -ne 1 ]; then
  echo "Usage: bash deploy/set-domain.sh your-domain.com"
  exit 1
fi

DOMAIN="$1"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

FILES=(
  "apps/web/index.html"
  "apps/web/public/robots.txt"
  "apps/web/public/sitemap.xml"
  "apps/web/src/lib/seo.ts"
  "DEPLOY.md"
)

for f in "${FILES[@]}"; do
  path="$ROOT/$f"
  if [ -f "$path" ]; then
    sed -i.bak "s/shohra\.com/${DOMAIN}/g; s/support@${DOMAIN}/support@${DOMAIN}/g" "$path"
    rm -f "$path.bak"
    echo "updated $f"
  fi
done

echo "Done. Domain set to ${DOMAIN}."
echo "Next: docker compose up -d --build"
