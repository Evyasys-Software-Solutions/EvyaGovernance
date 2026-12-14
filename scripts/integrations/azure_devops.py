"""Azure DevOps integration (Python mirror of azure_devops.js).

Reads layered config: env > ~/.evyasys/credentials > .evyasys/project.yaml.
Default mode is LIVE. Set EVYASYS_DRY_RUN=1 to preview.

Usage:
    python azure_devops.py create-stories  --file PATH [--id EVYA-id]
    python azure_devops.py create-subtasks --story EVYA-id --file PATH [--story-ado-id NUM]
    python azure_devops.py set-state       --id EVYA-id --state STATE
    python azure_devops.py get-work-item   --id EVYA-id

Plan-oriented API (mirror of the JS functions used by /evyasys:Plan):
    list_board, find_by_evya_ids, upsert_work_item, link_dependency, add_comment —
    idempotent: every item carries an `evya:<ID>` tag so a re-run updates the
    existing work item instead of creating a duplicate.
"""
from __future__ import annotations

import argparse
import base64
import json
import re
import sys
import time
import urllib.parse
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any

# Local import (this file lives in scripts/integrations/, lib/ is a sibling)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lib.evyasys_config import load_config  # noqa: E402
from lib.markdown_to_html import markdown_to_html  # noqa: E402

ADO_TAG_PREFIX = "evya:"
TAG_SEPARATOR = "; "
BATCH_SIZE = 200
TAG_QUERY_CHUNK = 40
MAX_ATTEMPTS = 3
BASE_DELAY_S = 0.5
MAX_RETRY_AFTER_S = 30.0
RETRYABLE_STATUS = {408, 429, 500, 502, 503, 504}
RATE_LIMIT_STATUS = {429}
JSON_PATCH = "application/json-patch+json"
JSON_BODY = "application/json"
BOARD_FIELDS = ["System.Id", "System.Title", "System.State", "System.WorkItemType", "System.Tags", "System.Parent"]
HIERARCHY_PARENT = "System.LinkTypes.Hierarchy-Reverse"
DEPENDENCY_PRED = "System.LinkTypes.Dependency-Reverse"
AC_FIELD = "Microsoft.VSTS.Common.AcceptanceCriteria"
FATAL_NETWORK_MARKERS = ("getaddrinfo", "name or service not known", "connection refused", "no route to host")
_UNSET: Any = object()


def _ado_url(cfg: dict, suffix: str) -> str:
    org = urllib.parse.quote(cfg["azure"]["org"], safe="")
    project = urllib.parse.quote(cfg["azure"]["project"], safe="")
    return f"https://dev.azure.com/{org}/{project}/_apis/wit/{suffix}"


def _wit_type_url(type_name: str) -> str:
    return f"workitems/${urllib.parse.quote(type_name, safe='')}?api-version=7.1"


def _request(
    cfg: dict,
    suffix: str,
    *,
    method: str = "GET",
    body: Any = None,
    content_type: str = JSON_PATCH,
    safe: bool | None = None,
) -> Any:
    """Call ADO. `safe` marks a call that can be repeated without side effects
    (reads, field replacement): it retries on 408/429/5xx. Unsafe calls (creates)
    retry only on 429, where ADO guarantees the request was not processed."""
    is_safe = (method == "GET") if safe is None else safe
    url = _ado_url(cfg, suffix)
    if cfg["dry_run"]:
        print(f"[evyasys:dry-run] ADO {method} {url}")
        if body is not None:
            print(f"[evyasys:dry-run] body={json.dumps(body, indent=2)}")
        return {"dryRun": True}
    if not cfg["azure"]["org"] or not cfg["azure"]["project"]:
        raise RuntimeError("AZURE_ORG/AZURE_PROJECT not set (.evyasys/project.yaml or env).")
    if not cfg["azure"]["pat"]:
        raise RuntimeError("No PAT available. Run scripts/login.sh (macOS/Linux) or scripts/setup.ps1 (Windows).")

    try:
        import requests  # type: ignore
    except ImportError as e:
        raise RuntimeError("Install requests: pip install requests") from e

    auth = base64.b64encode(f":{cfg['azure']['pat']}".encode()).decode()
    headers = {
        "Authorization": f"Basic {auth}",
        "Content-Type": content_type,
        "Accept": "application/json",
    }
    retryable = RETRYABLE_STATUS if is_safe else RATE_LIMIT_STATUS
    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            resp = requests.request(method, url, headers=headers, json=body)
        except (requests.ConnectionError, requests.Timeout) as e:
            if not is_safe or attempt >= MAX_ATTEMPTS or _is_fatal_network(e):
                raise
            time.sleep(BASE_DELAY_S * 2 ** (attempt - 1))
            continue
        if resp.ok:
            return resp.json()
        if resp.status_code not in retryable or attempt >= MAX_ATTEMPTS:
            raise requests.HTTPError(f"ADO {method} {url} failed: {resp.status_code} {resp.text}", response=resp)
        delay = _retry_after(resp)
        time.sleep(delay if delay is not None else BASE_DELAY_S * 2 ** (attempt - 1))
    raise RuntimeError("unreachable: retry loop exited without a response")


def _retry_after(resp: Any) -> float | None:
    """Seconds to wait from a Retry-After header (integer seconds or an HTTP date), capped."""
    raw = resp.headers.get("Retry-After")
    if not raw:
        return None
    try:
        return min(float(raw), MAX_RETRY_AFTER_S)
    except ValueError:
        pass
    try:
        wait = (parsedate_to_datetime(raw) - datetime.now(timezone.utc)).total_seconds()
    except (TypeError, ValueError):
        return None
    return min(max(wait, 0.0), MAX_RETRY_AFTER_S)


def _is_fatal_network(exc: Exception) -> bool:
    """Definitively unreachable — retrying only delays the failure."""
    text = str(exc).lower()
    return any(marker in text for marker in FATAL_NETWORK_MARKERS)


def _status_of(exc: Exception) -> int | None:
    response = getattr(exc, "response", None)
    return getattr(response, "status_code", None)


def _strip_workflow_meta(md: str) -> str:
    """Remove workflow-artifact content before posting to ADO.

    Strips metadata header lines (Key: Value pairs before the first ## section —
    Status, Epic, Priority, Module, Owner, and any future fields) and the
    ## Confirmation section. The local .md file is never modified.
    """
    lines = md.splitlines()
    first_section = next((i for i, l in enumerate(lines) if re.match(r"^##\s", l)), len(lines))
    cleaned = [
        "" if i < first_section and re.match(r"^[A-Za-z][A-Za-z ]*:\s*.+", line) else line
        for i, line in enumerate(lines)
    ]
    result = "\n".join(cleaned)
    result = re.sub(r"^##\s+Confirmation\b[\s\S]*", "", result, flags=re.IGNORECASE | re.MULTILINE)
    return result.strip()


def _parse_story(file: Path) -> dict:
    md = file.read_text(encoding="utf-8")
    title = "Untitled"
    for line in md.splitlines():
        if line.startswith("# "):
            title = line[2:].strip()
            break
    return {"title": title, "description": _strip_workflow_meta(md)}


def _link_to_parent(cfg: dict, child_ado_id: int, parent_ado_id: int) -> Any:
    """Set a parent–child hierarchy link. Used for Story→Epic and Task→Story."""
    numeric_parent = "".join(ch for ch in str(parent_ado_id) if ch.isdigit())
    if not numeric_parent:
        print(f"[evyasys] Invalid parent ADO ID '{parent_ado_id}' — skipping hierarchy link.")
        return None
    return _request(cfg, f"workitems/{child_ado_id}?api-version=7.1", method="PATCH", body=[_relation_op(cfg, HIERARCHY_PARENT, numeric_parent)])


def _relation_op(cfg: dict, rel: str, target_ado_id: Any) -> dict:
    return {
        "op": "add",
        "path": "/relations/-",
        "value": {
            "rel": rel,
            "url": _ado_url(cfg, f"workitems/{target_ado_id}"),
            "attributes": {"comment": "Linked by Evyasys"},
        },
    }


def find_epic(*, epic_id: str) -> int | None:
    """Search ADO for an existing Epic whose title matches epic_id.
    Returns the numeric ADO work item ID, or None if not found.
    Uses WIQL so the lookup works regardless of local map state."""
    cfg = load_config()
    if cfg["dry_run"]:
        return None
    safe_epic_id  = epic_id.replace("'", "''")
    safe_project  = cfg["azure"]["project"].replace("'", "''")
    safe_type     = cfg["work_item_types"]["epic"].replace("'", "''")
    wiql = {
        "query": (
            f"SELECT [System.Id] FROM WorkItems "
            f"WHERE [System.WorkItemType] = '{safe_type}' "
            f"AND [System.Title] = '{safe_epic_id}' "
            f"AND [System.TeamProject] = '{safe_project}'"
        ),
    }
    try:
        result = _request(cfg, "wiql?api-version=7.1", method="POST", body=wiql, content_type=JSON_BODY, safe=True)
        if result and result.get("workItems"):
            return result["workItems"][0]["id"]
    except Exception as e:
        print(f"[evyasys] Epic search failed (will attempt creation): {e}")
    return None


def create_epic(*, epic_id: str, title: str | None = None) -> Any:
    """Create an Epic work item. Called internally by create_stories."""
    cfg = load_config()
    display = title or epic_id
    description_html = markdown_to_html(f"# {display}\n\n**Epic ID:** {epic_id}")
    patch = [
        {"op": "add", "path": "/fields/System.Title", "value": display},
        {"op": "add", "path": "/fields/System.Description", "value": description_html},
    ]
    return _request(cfg, _wit_type_url(cfg["work_item_types"]["epic"]), method="POST", body=patch)


def create_stories(*, story_id: str | None, file: str, epic_id: str | None = None) -> Any:
    """Create a User Story work item and link it to its parent Epic."""
    cfg = load_config()
    parsed = _parse_story(Path(file))
    title = f"{story_id}: {parsed['title']}" if story_id else parsed["title"]
    patch = [
        {"op": "add", "path": "/fields/System.Title", "value": title},
        {"op": "add", "path": "/fields/System.Description", "value": markdown_to_html(parsed["description"])},
    ]
    created = _request(cfg, _wit_type_url(cfg["work_item_types"]["story"]), method="POST", body=patch)
    if epic_id and created and created.get("id") and not cfg["dry_run"]:
        try:
            _link_to_parent(cfg, created["id"], epic_id)
            print(f"[evyasys] Linked story {created['id']} → epic {epic_id}")
        except Exception as e:
            print(f"[evyasys] Epic link failed (story still created): {e}")
    return created


def create_subtasks(*, story_id: str, file: str, story_ado_id: int | None = None) -> Any:
    """Create Task work items. If story_ado_id is supplied, each task is linked
    to the parent User Story using the ADO hierarchy relation."""
    cfg = load_config()
    md = Path(file).read_text(encoding="utf-8")
    parts: list[str] = []
    cur: list[str] = []
    for line in md.splitlines():
        if line.lstrip().lower().startswith("## task"):
            if cur:
                parts.append("\n".join(cur)); cur = []
        cur.append(line)
    if cur:
        parts.append("\n".join(cur))
    parts = [p for p in parts[1:] if p.strip()]

    results = []
    for section in parts:
        first = next((l for l in section.splitlines() if l.strip()), "Untitled task")
        title_line = first.split("—", 1)[-1].strip() if "—" in first else first.lstrip("# ").strip()
        content_body = "\n".join(section.splitlines()[1:]).strip()
        full_md = f"## {title_line}\n\n{content_body}"
        patch = [
            {"op": "add", "path": "/fields/System.Title", "value": f"{story_id}: {title_line}"},
            {"op": "add", "path": "/fields/System.Description", "value": markdown_to_html(full_md)},
        ]
        created = _request(cfg, _wit_type_url(cfg["work_item_types"]["task"]), method="POST", body=patch)
        if story_ado_id and created and created.get("id") and not cfg["dry_run"]:
            try:
                _link_to_parent(cfg, created["id"], story_ado_id)
                print(f"[evyasys] Linked task {created['id']} → story {story_ado_id}")
            except Exception as e:
                print(f"[evyasys] Story link failed (task still created): {e}")
        results.append(created)
    return results


# Standard Evyasys state -> ADO state categories to try, in order. State names differ per process
# (Agile "Active", Scrum "Committed", Basic "Doing"); the categories do not.
_STATE_CATEGORIES: dict[str, list[str]] = {
    "in progress": ["InProgress"],
    "ready for qa": ["Resolved", "InProgress"],
    "in qa": ["Resolved", "InProgress"],
    "done": ["Completed"],
}
_TYPE_STATES: dict[str, list[dict]] = {}
_WORK_ITEM_NUMBER_RE = re.compile(r"^#?(\d+)$")


def _to_numeric_id(story_id: str | int) -> str:
    """An Evyasys id (EVYA-1042, EVYA-1042-T3) is never turned into a number: it would address an unrelated work item."""
    text = str(story_id).strip()
    match = _WORK_ITEM_NUMBER_RE.match(text)
    if not match:
        raise ValueError(f'"{text}" is not an Azure DevOps work item number - resolve it through the map first (run /evyasys:Plan).')
    return match.group(1)


def _valid_states(cfg: dict, work_item_type: str) -> list[dict]:
    key = f"{cfg['azure']['org']}/{cfg['azure']['project']}/{work_item_type}"
    if key not in _TYPE_STATES:
        res = _request(cfg, f"workitemtypes/{urllib.parse.quote(work_item_type)}/states?api-version=7.1", method="GET")
        _TYPE_STATES[key] = [{"name": s["name"], "category": s.get("category")} for s in (res or {}).get("value", [])]
    return _TYPE_STATES[key]


def _resolve_state(cfg: dict, numeric_id: str, requested: str) -> str:
    """Map a requested state to one the work item's type accepts; raise, naming the valid states, when none fits."""
    item = _request(cfg, f"workitems/{numeric_id}?fields=System.WorkItemType&api-version=7.1", method="GET")
    work_item_type = item["fields"]["System.WorkItemType"]
    states = _valid_states(cfg, work_item_type)
    wanted = str(requested).lower()

    for candidate in states:
        if candidate["name"].lower() == wanted:
            return candidate["name"]
    for category in _STATE_CATEGORIES.get(wanted, []):
        for candidate in states:
            if candidate["category"] == category:
                print(f'[evyasys] ADO #{numeric_id} ({work_item_type}) has no state "{requested}" - using "{candidate["name"]}".')
                return candidate["name"]
    valid = ", ".join(c["name"] for c in states)
    raise ValueError(f'State "{requested}" is not valid for {work_item_type} #{numeric_id}. Valid states: {valid}.')


def set_state(*, story_id: str | int, state: str) -> Any:
    cfg = load_config()
    # A dry run only previews, so an id that is not mapped yet still shows what would happen.
    numeric = str(story_id).lstrip("#") if cfg["dry_run"] else _to_numeric_id(story_id)
    target = state if cfg["dry_run"] else _resolve_state(cfg, numeric, state)
    patch = [{"op": "add", "path": "/fields/System.State", "value": target}]
    return _request(cfg, f"workitems/{numeric}?api-version=7.1", method="PATCH", body=patch)


def get_work_item(*, story_id: str | int) -> Any:
    cfg = load_config()
    return _request(cfg, f"workitems/{_to_numeric_id(story_id)}?api-version=7.1", method="GET")


# ── Plan-oriented API ─────────────────────────────────────────────────────────


def _parse_tags(raw: str | None) -> list[str]:
    return [t.strip() for t in (raw or "").split(";") if t.strip()]


def _merge_tags(existing: list[str], additions: list[str]) -> list[str]:
    seen = {t.lower() for t in existing}
    return existing + [t for t in additions if t.lower() not in seen]


def _to_board_item(item: dict) -> dict:
    fields = item.get("fields", {})
    tags = _parse_tags(fields.get("System.Tags"))
    tag = next((t for t in tags if t.startswith(ADO_TAG_PREFIX)), None)
    return {
        "adoId": item["id"],
        "type": fields.get("System.WorkItemType"),
        "title": fields.get("System.Title"),
        "state": fields.get("System.State"),
        "parentId": fields.get("System.Parent"),
        "tags": tags,
        "evyaId": tag[len(ADO_TAG_PREFIX):] if tag else None,
    }


def _fetch_items(cfg: dict, ids: list[int]) -> list[dict]:
    items: list[dict] = []
    for i in range(0, len(ids), BATCH_SIZE):
        res = _request(
            cfg, "workitemsbatch?api-version=7.1", method="POST", content_type=JSON_BODY, safe=True,
            body={"ids": ids[i:i + BATCH_SIZE], "fields": BOARD_FIELDS},
        )
        items.extend(_to_board_item(v) for v in res.get("value", []))
    return items


def _run_wiql(cfg: dict, query: str) -> list[int]:
    res = _request(cfg, "wiql?api-version=7.1", method="POST", content_type=JSON_BODY, safe=True, body={"query": query})
    return [w["id"] for w in res.get("workItems", [])]


def list_board(*, cfg: dict | None = None, include_tasks: bool = False) -> Any:
    """Read the board in one WIQL query + ceil(n/200) batch fetches."""
    cfg = cfg or load_config()
    if cfg["dry_run"]:
        return {"dryRun": True}
    types = [cfg["work_item_types"]["epic"], cfg["work_item_types"]["story"]]
    if include_tasks:
        types.append(cfg["work_item_types"]["task"])
    quoted = ", ".join("'" + t.replace("'", "''") + "'" for t in types)
    ids = _run_wiql(
        cfg,
        "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project "
        f"AND [System.WorkItemType] IN ({quoted}) AND [System.State] <> 'Removed' ORDER BY [System.Id]",
    )
    return _fetch_items(cfg, ids)


def get_items(*, ids: list[int], cfg: dict | None = None) -> Any:
    """Fetch board items (tags, parent, state) for known ADO IDs in ceil(n/200) requests."""
    cfg = cfg or load_config()
    if cfg["dry_run"]:
        return {"dryRun": True}
    return _fetch_items(cfg, ids) if ids else []


def find_by_evya_ids(*, evya_ids: list[str], cfg: dict | None = None) -> Any:
    """Resolve Evyasys IDs to work items by their `evya:<ID>` tag, a chunk at a time.
    Returns {"found": {id: adoId}, "items": {id: boardItem}, "duplicates": {id: [adoIds]}};
    the oldest wins. The items carry tags/parent/title so callers need no follow-up read."""
    cfg = cfg or load_config()
    if cfg["dry_run"]:
        return {"dryRun": True}
    wanted = set(evya_ids)
    hits: dict[str, list[dict]] = {}
    for i in range(0, len(evya_ids), TAG_QUERY_CHUNK):
        clause = " OR ".join(
            "[System.Tags] CONTAINS '" + ADO_TAG_PREFIX + eid.replace("'", "''") + "'"
            for eid in evya_ids[i:i + TAG_QUERY_CHUNK]
        )
        ids = _run_wiql(
            cfg,
            "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project "
            f"AND [System.State] <> 'Removed' AND ({clause})",
        )
        for item in _fetch_items(cfg, ids):
            if item["evyaId"] in wanted:
                hits.setdefault(item["evyaId"], []).append(item)
    found: dict[str, int] = {}
    items: dict[str, dict] = {}
    duplicates: dict[str, list[int]] = {}
    for eid, group in hits.items():
        group.sort(key=lambda x: x["adoId"])
        found[eid] = group[0]["adoId"]
        items[eid] = group[0]
        if len(group) > 1:
            duplicates[eid] = [x["adoId"] for x in group]
    return {"found": found, "items": items, "duplicates": duplicates}


def _semantic_fields(semantic: dict | None) -> dict:
    """Process-neutral values -> Azure DevOps field reference names (all optional by process template)."""
    s = semantic or {}
    fields: dict = {}
    if "storyPoints" in s:
        fields["Microsoft.VSTS.Scheduling.StoryPoints"] = s["storyPoints"]
    if "acceptanceHtml" in s:
        fields[AC_FIELD] = s["acceptanceHtml"]
    if "estimateHours" in s:
        fields["Microsoft.VSTS.Scheduling.OriginalEstimate"] = s["estimateHours"]
        fields["Microsoft.VSTS.Scheduling.RemainingWork"] = s["estimateHours"]
    if "activity" in s:
        fields["Microsoft.VSTS.Common.Activity"] = s["activity"]
    return fields


def upsert_work_item(
    *,
    work_item_type: str,
    evya_id: str,
    cfg: dict | None = None,
    ado_id: int | None = None,
    title: str | None = None,
    description_md: str | None = None,
    fields: dict | None = None,
    optional_fields: dict | None = None,
    semantic: dict | None = None,
    tags: list[str] | None = None,
    parent_ado_id: int | None = None,
    current_tags: list[str] | None = None,
    current_parent_id: Any = _UNSET,
) -> Any:
    """Create or update one work item, keyed by its Evyasys ID.

    ado_id absent  -> create, with the parent link inside the same request.
    ado_id present -> replace the supplied fields, merge tags (existing tags kept) and
                      re-parent when parent_ado_id differs from current_parent_id.
    Pass current_tags / current_parent_id (None = known to have no parent) from a prior batch read
    to avoid a per-item GET. `semantic` ({storyPoints, acceptanceHtml, estimateHours, activity}) is mapped to
    this tool's fields; a refused Acceptance Criteria field is folded into the description so the
    criteria are never lost. optional_fields are process-dependent (Activity, StoryPoints on
    non-Agile templates…); if ADO rejects some with a 400, only the fields it names are
    dropped (all of them if it names none) and the dropped names are returned in "degraded".
    Returns {"id", "created", "degraded"}."""
    cfg = cfg or load_config()
    if cfg["dry_run"]:
        return {"dryRun": True}

    required = dict(fields or {})
    optional = {**(optional_fields or {}), **_semantic_fields(semantic)}
    parent = int(parent_ado_id) if parent_ado_id is not None else None
    if title is not None:
        required["System.Title"] = title
    if description_md is not None:
        required["System.Description"] = markdown_to_html(_strip_workflow_meta(description_md))
    new_tags = [f"{ADO_TAG_PREFIX}{evya_id}", *(tags or [])]

    def to_patch(values: dict) -> list[dict]:
        return [{"op": "add", "path": f"/fields/{name}", "value": value} for name, value in values.items()]

    def write(patch_for: Any, request: Any) -> tuple[Any, list[str]]:
        nonlocal optional
        degraded: list[str] = []
        for attempt in range(1, MAX_ATTEMPTS + 1):
            try:
                return request(patch_for({**required, **optional})), degraded
            except Exception as e:  # noqa: BLE001 — only a 400 with optional fields is recoverable
                keys = list(optional)
                if _status_of(e) != 400 or not keys or attempt >= MAX_ATTEMPTS:
                    raise
                named = [k for k in keys if re.search(rf"\b{re.escape(k.split('.')[-1])}\b", str(e), re.IGNORECASE)]
                drop = named or keys
                degraded.extend(drop)
                optional = {k: v for k, v in optional.items() if k not in drop}
        raise RuntimeError("unreachable: write loop exited without a result")

    def fold_acceptance(item_id: int, degraded: list[str]) -> None:
        html = (semantic or {}).get("acceptanceHtml")
        if not html or AC_FIELD not in degraded:
            return
        body = [{"op": "add", "path": "/fields/System.Description",
                 "value": f"{required.get('System.Description', '')}<h2>Acceptance Criteria</h2>{html}"}]
        _request(cfg, f"workitems/{item_id}?api-version=7.1", method="PATCH", body=body, safe=True)

    if not ado_id:
        tagged = {"System.Tags": TAG_SEPARATOR.join(new_tags)}

        def patch_for_create(values: dict) -> list[dict]:
            ops = to_patch({**values, **tagged})
            if parent:
                ops.append(_relation_op(cfg, HIERARCHY_PARENT, parent))
            return ops

        res, degraded = write(
            patch_for_create,
            lambda body: _request(cfg, _wit_type_url(work_item_type), method="POST", body=body),
        )
        fold_acceptance(res["id"], degraded)
        return {"id": res["id"], "created": True, "degraded": degraded}

    parent_known = current_parent_id is not _UNSET
    parent_ok = not parent or (parent_known and current_parent_id is not None and int(current_parent_id) == parent)
    has_no_parent = parent_known and current_parent_id is None
    need_relations = not parent_ok and not has_no_parent

    existing = current_tags
    relations: list[dict] = []
    if existing is None or need_relations:
        current = _request(cfg, f"workitems/{ado_id}?$expand=relations&api-version=7.1")
        existing = _parse_tags(current["fields"].get("System.Tags"))
        relations = current.get("relations", [])

    extra_ops: list[dict] = []
    if not parent_ok:
        at = next((i for i, r in enumerate(relations) if r.get("rel") == HIERARCHY_PARENT), -1)
        if at >= 0:
            extra_ops.append({"op": "remove", "path": f"/relations/{at}"})
        extra_ops.append(_relation_op(cfg, HIERARCHY_PARENT, parent))

    tagged = {"System.Tags": TAG_SEPARATOR.join(_merge_tags(existing, new_tags))}
    res, degraded = write(
        lambda values: [*to_patch({**values, **tagged}), *extra_ops],
        lambda body: _request(cfg, f"workitems/{ado_id}?api-version=7.1", method="PATCH", body=body, safe=not extra_ops),
    )
    fold_acceptance(res["id"], degraded)
    return {"id": res["id"], "created": False, "degraded": degraded}


def link_dependency(*, successor_ado_id: int, predecessor_ado_id: int, cfg: dict | None = None) -> Any:
    """Make predecessor_ado_id a predecessor of successor_ado_id. An already-existing
    link is treated as success, so re-runs stay idempotent."""
    cfg = cfg or load_config()
    if cfg["dry_run"]:
        return {"dryRun": True}
    try:
        _request(
            cfg, f"workitems/{successor_ado_id}?api-version=7.1", method="PATCH",
            body=[_relation_op(cfg, DEPENDENCY_PRED, predecessor_ado_id)],
        )
    except Exception as e:  # noqa: BLE001
        response = getattr(e, "response", None)
        text = getattr(response, "text", "") or str(e)
        if not re.search(r"already exists", text, re.IGNORECASE):
            raise
    return {"linked": True}


def add_comment(*, ado_id: int, text: str, cfg: dict | None = None) -> Any:
    cfg = cfg or load_config()
    if cfg["dry_run"]:
        return {"dryRun": True}
    return _request(
        cfg, f"workItems/{ado_id}/comments?api-version=7.1-preview.4", method="POST",
        content_type=JSON_BODY, body={"text": markdown_to_html(text)},
    )


def main() -> None:
    p = argparse.ArgumentParser(prog="azure_devops.py")
    sub = p.add_subparsers(dest="cmd", required=True)
    cs = sub.add_parser("create-stories"); cs.add_argument("--file", required=True); cs.add_argument("--id", default=None)
    csub = sub.add_parser("create-subtasks"); csub.add_argument("--story", required=True); csub.add_argument("--file", required=True); csub.add_argument("--story-ado-id", type=int, default=None)
    ss = sub.add_parser("set-state"); ss.add_argument("--id", required=True); ss.add_argument("--state", required=True)
    gw = sub.add_parser("get-work-item"); gw.add_argument("--id", required=True)
    args = p.parse_args()

    if args.cmd == "create-stories":    out = create_stories(story_id=args.id, file=args.file)
    elif args.cmd == "create-subtasks": out = create_subtasks(story_id=args.story, file=args.file, story_ado_id=args.story_ado_id)
    elif args.cmd == "set-state":       out = set_state(story_id=args.id, state=args.state)
    elif args.cmd == "get-work-item":   out = get_work_item(story_id=args.id)
    else:
        p.error(f"Unknown command: {args.cmd}"); return
    print(json.dumps(out, indent=2, default=str))


if __name__ == "__main__":
    main()
