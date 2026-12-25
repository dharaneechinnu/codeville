from django.db import models


class Event(models.Model):
    """Every event is kept, so the history survives a restart and agents can read it later."""

    id = models.CharField(max_length=40, primary_key=True)
    ts = models.BigIntegerField(db_index=True)
    type = models.CharField(max_length=24, db_index=True)
    source = models.CharField(max_length=12)
    session_id = models.CharField(max_length=80, blank=True, default="", db_index=True)
    payload = models.JSONField()

    class Meta:
        ordering = ["ts"]

    def __str__(self) -> str:
        return f"{self.type} {self.id}"


class Project(models.Model):
    """A folder the user opened. The last one opened is what the agent tools work on by default."""

    root = models.CharField(max_length=1024, unique=True)
    name = models.CharField(max_length=200)
    kind = models.CharField(max_length=60, blank=True, default="")
    opened_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-opened_at"]

    def __str__(self) -> str:
        return self.name


class Searchable(models.Model):
    """A row that can also be found by meaning. The vector is a plain list of 32-bit numbers, so it is stored the same
    way in SQLite and in Postgres. `vector_model` says which model made it: vectors of two models cannot be compared."""

    vector = models.BinaryField(null=True, default=None)
    vector_model = models.CharField(max_length=160, blank=True, default="")

    class Meta:
        abstract = True


class Session(Searchable):
    """One conversation with an agent, or one run of the team. What was said is in the events; this is the way to find it."""

    id = models.CharField(max_length=80, primary_key=True)
    project = models.CharField(max_length=1024, db_index=True)
    agent = models.CharField(max_length=80, blank=True, default="")
    title = models.CharField(max_length=200, blank=True, default="")
    started = models.BigIntegerField()
    last = models.BigIntegerField(db_index=True)

    class Meta:
        ordering = ["-last"]

    def __str__(self) -> str:
        return self.title or self.id


class Memory(Searchable):
    """One thing to remember, in a sentence or two. An empty project means it holds in every project."""

    project = models.CharField(max_length=1024, blank=True, default="", db_index=True)
    kind = models.CharField(max_length=12, default="fact")
    text = models.TextField()
    digest = models.CharField(max_length=64)  # of the text, so the same thing is not kept twice
    source = models.CharField(max_length=8, default="you")  # you, agent
    kept = models.BooleanField(default=True, db_index=True)  # False: an agent suggested it and nobody has agreed yet
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at"]
        constraints = [models.UniqueConstraint(fields=["project", "digest"], name="memory_once_per_project")]

    def __str__(self) -> str:
        return self.text[:60]


class Person(models.Model):
    """Somebody who uses this server. There are no accounts: it is the owner of this computer, somebody with their own key,
    or a program on another computer that shares the server's token. The key itself is not kept, only its fingerprint."""

    id = models.CharField(max_length=48, primary_key=True)
    name = models.CharField(max_length=80, blank=True, default="")
    how = models.CharField(max_length=8, default="shared")  # owner, key, shared
    key_digest = models.CharField(max_length=64, blank=True, default="", db_index=True)
    note = models.CharField(max_length=300, blank=True, default="")
    paused = models.BooleanField(default=False)
    message = models.CharField(max_length=300, blank=True, default="")  # what a paused person reads
    features = models.JSONField(default=dict)  # only what differs from everybody: {"team": false}
    info = models.JSONField(default=dict)  # app, version, platform, mode
    created = models.BigIntegerField()
    seen = models.BigIntegerField(default=0)

    class Meta:
        ordering = ["name", "created"]

    def __str__(self) -> str:
        return self.name or self.id


class PersonDay(models.Model):
    """One person on one day: that they were here, and how many messages they sent. Never what they wrote."""

    person = models.ForeignKey(Person, on_delete=models.CASCADE, related_name="days")
    day = models.CharField(max_length=10, db_index=True)
    messages = models.IntegerField(default=0)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["person", "day"], name="one_row_per_person_and_day")]

    def __str__(self) -> str:
        return f"{self.person_id} {self.day}"


class AdminLog(models.Model):
    """What the admin changed, in a sentence."""

    ts = models.BigIntegerField(db_index=True)
    text = models.CharField(max_length=400)

    class Meta:
        ordering = ["-ts", "-id"]

    def __str__(self) -> str:
        return self.text


class Kit(models.Model):
    """What a finished conversation leaves behind for the next one: the handoff, what was learned, and a skill."""

    session = models.CharField(max_length=80, primary_key=True)
    project = models.CharField(max_length=1024, db_index=True)
    made = models.BigIntegerField(db_index=True)
    upto = models.BigIntegerField(default=0)  # the time of the last thing it covers
    by = models.CharField(max_length=80, blank=True, default="")  # the AI that wrote it; empty when it comes from facts only
    data = models.JSONField(default=dict)

    class Meta:
        ordering = ["-made"]

    def __str__(self) -> str:
        return self.session
