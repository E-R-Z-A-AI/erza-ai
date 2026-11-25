# `tasks new`: the bash port of tasks/TaskScaffold.ps1.

hk_task_slug() {
    local slug
    slug=$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+//; s/-+$//' | cut -c1-40 | sed -E 's/-+$//')
    printf '%s' "${slug:-task}"
}

# hk_task_new <repo root> <S-xxx/T-xxx> <title>; prints the folder, dies through fail() on a refusal.
hk_task_new() {
    local root=$1 id=$2 title=$3 scope task tasks template taken scope_dir slug folder file name text
    [[ $id =~ ^(S-[0-9]+)/(T-[0-9]+)$ ]] || fail 'tasks new needs an id like S-001/T-001 and a title: tasks new S-001/T-001 "what changes"'
    scope=${BASH_REMATCH[1]}; task=${BASH_REMATCH[2]}
    case "$title" in ''|*$'\n'*|*$'\r'*) fail 'tasks new needs a one-line title: tasks new S-001/T-001 "what changes"' ;; esac
    tasks="$root/.agents/tasks"; template="$tasks/_TEMPLATE"
    [ -d "$template" ] || fail "no template at $template; run the installer (--update) to restore it"
    taken=$(find "$tasks" -type d -name "$task" -o -type d -name "$task-*" 2>/dev/null | grep -v '/_TEMPLATE' |
        while IFS= read -r d; do p=${d%/*}; p=${p##*/}; case "$p" in "$scope"|"$scope"-*) printf '%s\n' "${d#"$root"/}" ;; esac; done)
    [ -z "$taken" ] || fail "$scope/$task already exists: $(printf '%s' "$taken" | paste -sd, - | sed 's/,/, /g')"
    scope_dir=$(find "$tasks" -mindepth 1 -maxdepth 1 -type d \( -name "$scope" -o -name "$scope-*" \) | LC_ALL=C sort | head -n 1)
    scope_dir=${scope_dir:-$tasks/$scope}
    slug=$(hk_task_slug "$title")
    folder="$scope_dir/$task-$slug"
    mkdir -p "$folder"
    while IFS= read -r file; do
        name=${file##*/}
        text=$(cat "$file"; printf x); text=${text%x}
        text=${text//\{T-000\}-\{name\}/"$task-$slug"}; text=${text//\{T-000\}/"$task"}; text=${text//\{S-000\}/"$scope"}; text=${text//\{title\}/"$title"}
        if [ "$name" = CONTRACT.md ]; then
            text=$(printf '%s' "$text" | TASK="$task" SCOPE="$scope" TITLE="$title" awk '
                /^id: T-000/ { print "id: " ENVIRON["TASK"]; next } /^scope: S-000/ { print "scope: " ENVIRON["SCOPE"]; next } /^title:/ && !t { print "title: " ENVIRON["TITLE"]; t = 1; next } { print }'; printf x); text=${text%x}
        fi
        printf '%s' "$text" > "$folder/$name"
    done < <(find "$template" -maxdepth 1 -type f | LC_ALL=C sort)
    printf '{"id":%s,"folder":%s,"next":%s}\n' "$(hk_json_string "$scope/$task")" "$(hk_json_string "${folder#"$root"/}")" "$(hk_json_string 'Fill in the {placeholders}, then run: workflow tasks check')"
}
