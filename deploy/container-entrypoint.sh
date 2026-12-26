#!/bin/sh
set -eu
# Maintenance commands must not migrate the database they are backing up.
if [ "${1:-}" = node ] && [ "${2:-}" = backend/dist/index.js ]; then
  node node_modules/prisma/build/index.js migrate deploy --schema backend/prisma/schema.prisma
fi
exec "$@"
