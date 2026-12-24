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


class FileWriteSerializer(FileSerializer):
    content = serializers.CharField(allow_blank=True, trim_whitespace=False, max_length=2_000_000)
    base = serializers.CharField(allow_blank=True, trim_whitespace=False, max_length=2_000_000)


class AIEditSerializer(FileSerializer):
    instruction = serializers.CharField(max_length=4000, error_messages={"required": "Type what to change", "blank": "Type what to change"})
    provider = serializers.CharField(required=False, allow_blank=True, max_length=40)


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
    name = serializers.CharField(error_messages={"required": "Give the project a name", "blank": "Give the project a name"})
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


class SkillSerializer(FolderSerializer):
    name = serializers.CharField(max_length=64, error_messages={"required": "Pick a skill", "blank": "Pick a skill"})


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
