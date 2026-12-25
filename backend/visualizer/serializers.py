from __future__ import annotations

from pathlib import Path

from rest_framework import serializers


class FolderSerializer(serializers.Serializer):
    path = serializers.CharField(error_messages={"required": "Send a folder path", "blank": "Send a folder path"})

    def validate_path(self, value: str) -> str:
        p = Path(value).expanduser().resolve()
        if not p.is_dir():
            raise serializers.ValidationError(f"That folder does not exist: {p}")
        return str(p)


class RunSerializer(serializers.Serializer):
    command = serializers.CharField(error_messages={"required": "Send a command to run", "blank": "Send a command to run"})
    cwd = serializers.CharField(error_messages={"required": "Send a folder to run it in", "blank": "Send a folder to run it in"})

    def validate_cwd(self, value: str) -> str:
        p = Path(value).expanduser().resolve()
        if not p.is_dir():
            raise serializers.ValidationError(f"That folder does not exist: {p}")
        return str(p)

    root = serializers.CharField(required=False, allow_blank=True)

    def validate_root(self, value: str) -> str:
        if not value:
            return value
        p = Path(value).expanduser().resolve()
        if not p.is_dir():
            raise serializers.ValidationError(f"That folder does not exist: {p}")
        return str(p)

    def validate_command(self, value: str) -> str:
        if not value.strip():
            raise serializers.ValidationError("Send a command to run")
        return value


class FileSerializer(FolderSerializer):
    file = serializers.CharField(error_messages={"required": "Send the file to open", "blank": "Send the file to open"})


class CheckpointSerializer(FolderSerializer):
    id = serializers.CharField(max_length=60, error_messages={"required": "Send the checkpoint", "blank": "Send the checkpoint"})
    files = serializers.ListField(child=serializers.CharField(trim_whitespace=False), required=False, allow_null=True, default=None)


class FolderListSerializer(FolderSerializer):
    folder = serializers.CharField(required=False, allow_blank=True, default="", trim_whitespace=False, max_length=2000)


class FileMakeSerializer(FileSerializer):
    file = serializers.CharField(trim_whitespace=False, max_length=2000, error_messages={"required": "Type a name", "blank": "Type a name"})
    folder = serializers.BooleanField(default=False)


class FileRenameSerializer(FileMakeSerializer):
    to = serializers.CharField(trim_whitespace=False, max_length=2000, error_messages={"required": "Type the new name", "blank": "Type the new name"})


class SearchSerializer(FolderSerializer):
    query = serializers.CharField(trim_whitespace=False, max_length=2000, error_messages={"required": "Type what to find", "blank": "Type what to find"})
    regex = serializers.BooleanField(default=False)
    case = serializers.BooleanField(default=False)
    word = serializers.BooleanField(default=False)
    include = serializers.CharField(required=False, allow_blank=True, default="", max_length=1000)
    exclude = serializers.CharField(required=False, allow_blank=True, default="", max_length=1000)


class ReplaceSerializer(SearchSerializer):
    replace = serializers.CharField(trim_whitespace=False, allow_blank=True, max_length=10_000)
    files = serializers.ListField(child=serializers.CharField(trim_whitespace=False), required=False, allow_null=True, default=None)


class VersionsSerializer(FileMakeSerializer):
    staged = serializers.BooleanField(default=False)


class BranchSerializer(FolderSerializer):
    name = serializers.CharField(max_length=250, error_messages={"required": "Type a branch name", "blank": "Type a branch name"})
    create = serializers.BooleanField(default=False)


class CompleteSerializer(FileMakeSerializer):
    before = serializers.CharField(allow_blank=True, trim_whitespace=False, max_length=20_000)
    after = serializers.CharField(allow_blank=True, trim_whitespace=False, max_length=20_000)


class TermOpenSerializer(FolderSerializer):
    cols = serializers.IntegerField(min_value=2, max_value=1000, default=80)
    rows = serializers.IntegerField(min_value=1, max_value=500, default=24)


class TermSerializer(serializers.Serializer):
    id = serializers.CharField(max_length=60)
    data = serializers.CharField(required=False, allow_blank=True, trim_whitespace=False, max_length=1_000_000)
    cols = serializers.IntegerField(required=False, min_value=2, max_value=1000)
    rows = serializers.IntegerField(required=False, min_value=1, max_value=500)
    close = serializers.BooleanField(default=False)


class FileWriteSerializer(FileSerializer):
    content = serializers.CharField(allow_blank=True, trim_whitespace=False, max_length=2_000_000)
    base = serializers.CharField(allow_blank=True, trim_whitespace=False, max_length=2_000_000)
    # The person typed this; it is not an agent's change.
    mine = serializers.BooleanField(default=False)


class AIEditSerializer(FileSerializer):
    instruction = serializers.CharField(max_length=4000, error_messages={"required": "Type what to change", "blank": "Type what to change"})
    provider = serializers.CharField(required=False, allow_blank=True, max_length=40)
    # The text in the editor, when it is newer than the file.
    content = serializers.CharField(required=False, allow_blank=True, trim_whitespace=False, max_length=2_000_000)
    # The lines the person has selected, as [first, last].
    lines = serializers.ListField(child=serializers.IntegerField(min_value=1), required=False, min_length=2, max_length=2)


class AISettingsSerializer(serializers.Serializer):
    provider = serializers.CharField(max_length=40)
    apiKey = serializers.CharField(required=False, allow_blank=True, max_length=400, trim_whitespace=True)
    model = serializers.CharField(required=False, allow_blank=True, max_length=200)
    baseUrl = serializers.CharField(required=False, allow_blank=True, max_length=400)
    clearKey = serializers.BooleanField(required=False, default=False)
    makeActive = serializers.BooleanField(required=False, default=False)


class StageSerializer(FolderSerializer):
    files = serializers.ListField(child=serializers.CharField(), allow_empty=False, error_messages={"required": "Pick the files", "empty": "Pick the files"})
    stage = serializers.BooleanField(default=True)


class CommitSerializer(FolderSerializer):
    simple = serializers.BooleanField(default=False)
    message = serializers.CharField(allow_blank=True, default="")


class PushSerializer(FolderSerializer):
    setUpstream = serializers.BooleanField(default=False)


class AgentSerializer(FolderSerializer):
    prompt = serializers.CharField(error_messages={"required": "Write what you want done", "blank": "Write what you want done"})
    model = serializers.CharField(required=False, allow_blank=True, default="")
    acceptEdits = serializers.BooleanField(default=True)
    # Continue this Claude Code session; empty continues the project's latest one.
    sessionId = serializers.CharField(required=False, allow_blank=True, default="")
    # Start a new conversation instead of continuing.
    fresh = serializers.BooleanField(default=False)
    # Which AI engine gets the prompt; empty means Claude Code.
    engine = serializers.CharField(required=False, allow_blank=True, default="", max_length=40)
    # Let Claude Code run exactly what it was refused in its last turn, for this prompt only.
    allowDenied = serializers.BooleanField(default=False)
    # Earlier conversations whose notes go with this prompt.
    attach = serializers.ListField(child=serializers.CharField(max_length=80), required=False, max_length=3, default=list)
    # Read only, and answer with a plan.
    plan = serializers.BooleanField(default=False)


class EngineSerializer(serializers.Serializer):
    engine = serializers.CharField(max_length=40, error_messages={"required": "Pick an AI engine", "blank": "Pick an AI engine"})


class NewProjectSerializer(serializers.Serializer):
    parent = serializers.CharField(error_messages={"required": "Choose where to put the project", "blank": "Choose where to put the project"})
    name = serializers.CharField(max_length=120, error_messages={"required": "Give the project a name", "blank": "Give the project a name"})
    template = serializers.CharField(default="empty")


class CloneSerializer(serializers.Serializer):
    parent = serializers.CharField(error_messages={"required": "Choose where to put the project", "blank": "Choose where to put the project"})
    url = serializers.CharField(error_messages={"required": "Paste a repository link", "blank": "Paste a repository link"})


class TeamStartSerializer(FolderSerializer):
    request = serializers.CharField(max_length=8000, error_messages={"required": "Tell the team what to do", "blank": "Tell the team what to do"})
    attach = serializers.ListField(child=serializers.CharField(max_length=80), required=False, max_length=3, default=list)


class TeamAnswerSerializer(serializers.Serializer):
    runId = serializers.CharField(max_length=80)
    gate = serializers.ChoiceField(choices=["pick", "design", "security"])
    roles = serializers.ListField(child=serializers.CharField(max_length=60), required=False, max_length=50)
    approve = serializers.BooleanField(required=False, default=False)
    proceed = serializers.BooleanField(required=False, default=False)


class AgentFileSerializer(FolderSerializer):
    scope = serializers.ChoiceField(choices=["project", "mine"], default="project")
    name = serializers.CharField(max_length=60, required=False, allow_blank=True, default="")


class AgentSaveSerializer(AgentFileSerializer):
    agent = serializers.DictField()


class AgentDraftSerializer(FolderSerializer):
    idea = serializers.CharField(max_length=2000, error_messages={"required": "Describe the agent you want", "blank": "Describe the agent you want"})


class AgentAllowSerializer(AgentFileSerializer):
    # What the person was shown. Another list than the one in the file is refused.
    commands = serializers.ListField(child=serializers.CharField(max_length=300), max_length=10)


class AgentTellSerializer(FolderSerializer):
    agent = serializers.DictField()


class AgentTrySerializer(AgentTellSerializer):
    task = serializers.CharField(max_length=4000, error_messages={"required": "Write a request to try it with", "blank": "Write a request to try it with"})


class SkillSerializer(FolderSerializer):
    name = serializers.CharField(max_length=64, error_messages={"required": "Pick a skill", "blank": "Pick a skill"})


class SkillSaveSerializer(FolderSerializer):
    name = serializers.CharField(max_length=64, required=False, allow_blank=True, default="")
    description = serializers.CharField(max_length=2000, required=False, allow_blank=True, default="")
    body = serializers.CharField(max_length=60_000, required=False, allow_blank=True, default="", trim_whitespace=False)
    # The skill that is being edited. Without it, an existing skill is never written over.
    replaces = serializers.CharField(max_length=64, required=False, allow_blank=True, default="")


class SkillDraftSerializer(FolderSerializer):
    idea = serializers.CharField(max_length=2000, error_messages={"required": "Describe the job", "blank": "Describe the job"})


class SkillTrySerializer(SkillSaveSerializer):
    task = serializers.CharField(max_length=4000, error_messages={"required": "Write a request to try it with", "blank": "Write a request to try it with"})


class SkillsFromSerializer(FolderSerializer):
    url = serializers.CharField(max_length=400, error_messages={"required": "Paste a repository link", "blank": "Paste a repository link"})
    # Leave out to see what the repository offers; name them to copy them into the project.
    names = serializers.ListField(child=serializers.CharField(max_length=64), required=False, allow_empty=False, max_length=50)


class MemorySerializer(FolderSerializer):
    """No id adds one; an id changes that one."""

    id = serializers.IntegerField(required=False, allow_null=True, default=None)
    text = serializers.CharField(required=False, allow_null=True, allow_blank=True, default=None, max_length=5000)
    kind = serializers.ChoiceField(choices=["rule", "decision", "fact", "preference"], required=False, allow_null=True, default=None)
    everywhere = serializers.BooleanField(required=False, allow_null=True, default=None)
    kept = serializers.BooleanField(required=False, allow_null=True, default=None)


class MemoryIdSerializer(FolderSerializer):
    id = serializers.IntegerField()


class SessionFindSerializer(FolderSerializer):
    q = serializers.CharField(required=False, allow_blank=True, default="", max_length=400)


class SessionIdSerializer(FolderSerializer):
    id = serializers.CharField(max_length=80)


# ---------- running, code, phones, handoffs and how it works ----------

class SetupSerializer(FolderSerializer):
    kind = serializers.ChoiceField(choices=["git", "java", "maven", "gradle", "node"], required=False)
    helps = serializers.BooleanField(default=False)
    # The id of the setup that is asked, and the answer to what it asks.
    id = serializers.CharField(required=False, max_length=80)
    yes = serializers.BooleanField(required=False, allow_null=True, default=None)
    stop = serializers.BooleanField(default=False)


class NameSerializer(FolderSerializer):
    name = serializers.CharField(max_length=120)
    file = serializers.CharField(required=False, allow_blank=True, default="", max_length=1000)
    line = serializers.IntegerField(required=False, default=0, min_value=0)


class PhoneSetupSerializer(SetupSerializer):
    kind = serializers.ChoiceField(choices=["android", "ios"], required=False)
    licence = serializers.BooleanField(default=False)


class PhoneSerializer(FolderSerializer):
    id = serializers.CharField(max_length=200)
    act = serializers.ChoiceField(choices=["start", "stop", "screen", "touch", "web", "app", "crash"])
    x = serializers.IntegerField(required=False, min_value=0, max_value=20000)
    y = serializers.IntegerField(required=False, min_value=0, max_value=20000)
    x2 = serializers.IntegerField(required=False, min_value=0, max_value=20000)
    y2 = serializers.IntegerField(required=False, min_value=0, max_value=20000)
    key = serializers.ChoiceField(choices=["back", "home", "recent", "enter", "delete", "power"], required=False)
    text = serializers.CharField(required=False, max_length=500, trim_whitespace=False)
    port = serializers.IntegerField(required=False, min_value=1, max_value=65535)
    cwd = serializers.CharField(required=False, allow_blank=True, default="", max_length=1000)

    def validate(self, d):
        if d["act"] == "touch" and not (d.get("key") or d.get("text") or ("x" in d and "y" in d and ("x2" in d) == ("y2" in d))):
            raise serializers.ValidationError({"act": "Say where to touch, which key, or what to type"})
        if d["act"] == "web" and "port" not in d:
            raise serializers.ValidationError({"port": "Say which port the site is on"})
        return d


class HandoffSerializer(FolderSerializer):
    id = serializers.CharField(max_length=80)
    ai = serializers.BooleanField(required=False, allow_null=True, default=None)


class HandoffSettingsSerializer(serializers.Serializer):
    auto = serializers.BooleanField(required=False, allow_null=True, default=None)
    ai = serializers.BooleanField(required=False, allow_null=True, default=None)
    file = serializers.BooleanField(required=False, allow_null=True, default=None)


class HandoffSkillSerializer(HandoffSerializer):
    drop = serializers.BooleanField(default=False)
    name = serializers.CharField(max_length=64, required=False, allow_blank=True, default="")
    description = serializers.CharField(max_length=2000, required=False, allow_blank=True, default="")
    body = serializers.CharField(max_length=60_000, required=False, allow_blank=True, default="", trim_whitespace=False)


class ExplainSerializer(FolderSerializer):
    kind = serializers.ChoiceField(choices=["feature", "folder"])
    id = serializers.CharField(allow_blank=True, max_length=1000)
    simple = serializers.BooleanField(default=False)
