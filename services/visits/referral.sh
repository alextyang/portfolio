#!/bin/sh
set +x
set -eu

env_file=/etc/portfolio/secrets/visits.env
if [ ! -r "$env_file" ]; then
  printf '%s\n' 'visits referral: cannot read /etc/portfolio/secrets/visits.env' >&2
  exit 1
fi

database_url=
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in
    DATABASE_URL=*) database_url=${line#DATABASE_URL=}; break ;;
  esac
done < "$env_file"
if [ -z "$database_url" ]; then
  printf '%s\n' 'visits referral: DATABASE_URL is missing from visits.env' >&2
  exit 1
fi
case "$database_url" in
  postgresql://*:*@*:*/*) ;;
  *) printf '%s\n' 'visits referral: DATABASE_URL must use postgresql://USER:PASSWORD@HOST:PORT/DB' >&2; exit 1 ;;
esac

connection=${database_url#postgresql://}
db_user=${connection%%:*}
connection=${connection#*:}
PGPASSWORD=${connection%%@*}
connection=${connection#*@}
db_host=${connection%%:*}
connection=${connection#*:}
db_port=${connection%%/*}
db_name=${connection#*/}
export PGPASSWORD
unset database_url connection line

CDPATH='' cd -P "$(dirname "$0")"
case "${1:-}" in
  install)
    [ "$#" -eq 1 ] || exit 2
    exec psql -X -v ON_ERROR_STOP=1 -h "$db_host" -p "$db_port" -U "$db_user" -d "$db_name" -f referrals.sql
    ;;
  list)
    [ "$#" -eq 1 ] || exit 2
    exec psql -X -qAt -v ON_ERROR_STOP=1 -h "$db_host" -p "$db_port" -U "$db_user" -d "$db_name" -c "SELECT coalesce(json_object_agg(code, name ORDER BY code), '{}'::json) FROM portfolio.referral"
    ;;
  set)
    [ "$#" -eq 2 ] || exit 2
    # Names travel only through stdin and the child environment, never argv or logs.
    PORTFOLIO_REFERRAL_NAME=
    IFS= read -r PORTFOLIO_REFERRAL_NAME || [ -n "$PORTFOLIO_REFERRAL_NAME" ] || exit 2
    extra=
    if IFS= read -r extra || [ -n "$extra" ]; then exit 2; fi
    case "$PORTFOLIO_REFERRAL_NAME" in
      ''|*[!a-z0-9-]*|-*|*-|*--*) exit 2 ;;
    esac
    [ "${#PORTFOLIO_REFERRAL_NAME}" -le 50 ] || exit 2
    printf '%s\n' "$2" | LC_ALL=C grep -Eq '^(alexya\.ng|alex\.garden)/(portfolio|Portfolio)/[A-Za-z0-9]{1,2}$' || exit 2
    export PORTFOLIO_REFERRAL_NAME
    status=0
    psql -X -q -v ON_ERROR_STOP=1 -v code="$2" -h "$db_host" -p "$db_port" -U "$db_user" -d "$db_name" -f referral-set.sql || status=$?
    unset PORTFOLIO_REFERRAL_NAME
    exit "$status"
    ;;
  *) printf '%s\n' 'usage: referral.sh install | list | set CODE (name on stdin)' >&2; exit 2 ;;
esac
