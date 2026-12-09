"""The Domain Expert and the project's domain pack. A stand-in plays each agent, as in test_team."""
import json

from visualizer import domain, team

from test_team import Script, agree, clean, done, lead, play, project, start, wait, write  # noqa: F401  (fixtures)


def expert(note="Brief.", **result):
    return lambda root, p: done(note, **result)


def make_pack(auth, project, **answers):
    r = auth.post("/api/team/domain/setup", {"path": str(project), "domain": "payments", "name": "Shop payments",
                                              "answers": {"users": "customers", "never": "a customer is charged twice", **answers}}, format="json")
    assert r.status_code == 200, r.content
    return r.json()["pack"]


def test_the_domain_is_guessed_from_the_project(auth, project):
    (project / "README.md").write_text("# Shop\nCustomers fill a cart, checkout and pay with Stripe. Refunds go back to the card.")
    body = auth.get("/api/team/domain", {"path": str(project)}).json()
    assert body["pack"] is None and len(body["questions"]) == 5
    assert body["detect"]["domain"] in ("shop", "payments") and body["detect"]["confidence"] in ("medium", "high")
    assert "cart" in body["detect"]["evidence"] or "refund" in body["detect"]["evidence"]


def test_a_pack_is_made_from_a_starter_and_the_answers_and_exported_as_a_skill(auth, project):
    pack = make_pack(auth, project, words="Order: a paid cart")
    assert pack["version"] == 1 and pack["slug"] == "shop-payments"
    assert "Must never happen: a customer is charged twice." in pack["files"]["rules"]
    assert "Order: a paid cart" in pack["files"]["glossary"] and "Used by: customers." in pack["files"]["brief"]
    skill = (project / ".claude/skills/shop-payments/SKILL.md").read_text()
    assert skill.startswith("---\nname: shop-payments\n") and "- Never log card numbers or full payment tokens." in skill
    assert (project / ".codeville/domain/rules.md").read_text().startswith("# Rules\n\n- ")
    again = auth.post("/api/team/domain/setup", {"path": str(project), "domain": "shop"}, format="json")
    assert again.status_code == 409


def test_nothing_is_learned_without_your_ok(auth, project):
    make_pack(auth, project)
    r = auth.post("/api/team/domain/learn", {"path": str(project), "file": "rules", "text": "Refunds over $500 need a manager"}, format="json").json()
    item = r["pack"]["pending"][0]
    assert r["pack"]["version"] == 1 and "Refunds over $500 need a manager" not in r["pack"]["files"]["rules"]
    r = auth.post("/api/team/domain/decide", {"path": str(project), "approve": [item["id"]]}, format="json").json()
    assert r["pack"]["version"] == 2 and r["pack"]["pending"] == [] and "Refunds over $500 need a manager" in r["pack"]["files"]["rules"]
    assert "Refunds over $500 need a manager" in (project / ".claude/skills/shop-payments/SKILL.md").read_text()
    r = auth.post("/api/team/domain/save", {"path": str(project), "files": {"checks": ["Pay twice charges once"]}}, format="json").json()
    assert r["pack"]["version"] == 3 and r["pack"]["files"]["checks"] == ["Pay twice charges once"] and r["pack"]["files"]["rules"]


def test_a_request_that_touches_the_pack_brings_the_domain_expert_first_and_a_check_at_the_end(auth, project, monkeypatch):
    make_pack(auth, project)
    prompts = {}
    keep = lambda role, reply: lambda r, p: (prompts.setdefault(role, []).append(p), reply(r, p))[1]  # noqa: E731
    script = play(monkeypatch, Script(lead=lead("developer"), developer=keep("developer", lambda r, p: done("Fixed refund.")),
                                      domain=keep("domain", expert("Refunds must be idempotent.", learn=[{"file": "checks", "text": "Refund pressed twice refunds once."}]))))
    start(auth, project, "Refunds sometimes charge the customer twice")
    run = wait("pick")
    assert [p["role"] for p in run.pick][0] == "domain"
    agree(auth, run)
    run = wait("done")
    assert script.calls == ["lead", "domain", "developer", "domain"]
    assert [s.mode for s in run.stages if s.role == "domain"] == ["brief", "check"]
    assert "Your job now: BRIEF" in prompts["domain"][0] and "Your job now: CHECK" in prompts["domain"][1]
    assert "Every charge and refund sends an idempotency key" in prompts["developer"][0]
    assert [x["text"] for x in run.learned] == ["Refund pressed twice refunds once."] and run.learned[0]["id"]
    assert domain.load(project)["version"] == 1 and domain.load(project)["pending"][0]["text"] == "Refund pressed twice refunds once."


def test_a_request_that_breaks_a_rule_waits_and_the_safer_way_is_passed_on(auth, project, monkeypatch):
    make_pack(auth, project)
    prompts = {}
    play(monkeypatch, Script(lead=lead("domain", "developer"),
                             domain=expert("Stop.", blocked={"rule": "Never log card numbers or full payment tokens.", "safer": "Log the last 4 digits and the error code."}),
                             developer=lambda r, p: (prompts.__setitem__("developer", p), done())[1]))
    start(auth, project, "Log the full card details so I can debug failed payments")
    agree(auth, wait("pick"))
    run = wait("domain")
    assert run.ask["kind"] == "blocked" and run.ask["options"][0] == "Use the safer way: Log the last 4 digits and the error code."
    r = auth.post("/api/team/answer", {"runId": run.id, "gate": "domain", "choice": 0}, format="json")
    assert r.status_code == 200, r.content
    run = wait("done")
    assert "Do not break the rule \"Never log card numbers or full payment tokens\". Instead: Log the last 4 digits" in prompts["developer"]
    assert run.ask is None and "## Your decisions" in run.summary


def test_stopping_at_the_domain_question_writes_no_code(auth, project, monkeypatch):
    make_pack(auth, project)
    script = play(monkeypatch, Script(lead=lead("domain", "developer"), domain=expert("?", question={"q": "How is the average computed?", "options": ["Same weight", "By credits"]})))
    start(auth, project, "The refund average is wrong")
    agree(auth, wait("pick"))
    run = wait("domain")
    auth.post("/api/team/answer", {"runId": run.id, "gate": "domain", "stop": True}, format="json")
    run = wait("stopped")
    assert "developer" not in script.calls


def test_your_answer_becomes_a_word_in_the_glossary_once_you_approve(auth, project, monkeypatch):
    make_pack(auth, project)
    play(monkeypatch, Script(lead=lead("domain", "developer"), domain=expert("?", question={"q": "How is the average computed?", "options": ["Same weight", "By credits"]})))
    start(auth, project, "The refund average is wrong")
    agree(auth, wait("pick"))
    run = wait("domain")
    auth.post("/api/team/answer", {"runId": run.id, "gate": "domain", "choice": 1}, format="json")
    run = wait("done")
    assert "How is the average computed? The person answered: By credits" in run.decisions
    assert any(x["text"] == "How is the average computed: By credits" and x["file"] == "glossary" for x in run.learned)


def test_a_broken_rule_found_by_the_check_sends_the_developer_back(auth, project, monkeypatch):
    make_pack(auth, project)
    checks = [lambda r, p: done("Brief."), lambda r, p: done("Rule broken.", status="fail"), lambda r, p: done("Pass.")]
    script = play(monkeypatch, Script(lead=lead("developer"), domain=checks))
    start(auth, project, "Make refunds faster")
    agree(auth, wait("pick"))
    run = wait("done")
    assert script.calls == ["lead", "domain", "developer", "domain", "developer", "domain"]


def test_without_a_pack_the_expert_still_suggests_one_and_you_can_make_it(auth, project, monkeypatch):
    play(monkeypatch, Script(lead=lead("domain", "developer"), domain=expert("New project.", learn=[{"file": "brief", "text": "Food delivery app."}])))
    start(auth, project, "Add live delivery tracking")
    agree(auth, wait("pick"))
    run = wait("done")
    assert run.learned == [{"id": "", "file": "brief", "text": "Food delivery app.", "why": "", "from": f"Team run {run.id}"}]
    r = auth.post("/api/team/domain/setup", {"path": str(project), "domain": "delivery", "learn": run.learned}, format="json").json()
    assert "Food delivery app." in r["pack"]["files"]["brief"] and r["pack"]["version"] == 2


def test_the_domain_expert_never_changes_files(auth, project, monkeypatch):
    make_pack(auth, project)
    play(monkeypatch, Script(lead=lead("domain"), domain=lambda r, p: (write("src/cart.py", "oops\n")(r), done())[1]))
    start(auth, project, "Explain how refunds work")
    agree(auth, wait("pick"))
    run = wait("done")
    assert (project / "src/cart.py").read_text().startswith("def total") and run.stages[0].putBack == ["src/cart.py"]
