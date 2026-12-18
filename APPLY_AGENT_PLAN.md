# Apply Agent Plan

Status: **plan only**. No application code, schemas or routes have been changed.

## 1. Confirmed decisions

| Decision | Choice |
|---|---|
| Home repository | This one (`job-scrapper`). Opensky and career-ops are **references only**, never runtime dependencies. |
| Input | No voice. The LLM emits typed commands; the action layer executes them. |
| First target | Company career pages, starting with **Greenhouse**. |
| Brains | **Both**: the backend LLM maps profile → answers and builds the plan; an AI CLI agent orchestrates runs and handles `needs_input`. Both use one shared contract. |
| Unknown questions | If a form asks something we cannot answer from the profile, add it to the **Profile section** as a pending question. The user answers it there; we summarise and store both the question and the answer for reuse. |
| Run trigger | Add an **Agent button** in the Action section. Clicking it starts the process. |
| Autonomy | Auto-submit **after N clean dry runs**, enabled per portal through an allowlist. |
| Canonical facts | Extended `user_profiles` + existing `resume_versions` + answered pending questions in this repo. |

## 2. Goal and non-goals

**Goal:** given a job URL and a complete profile, fill and submit a company careers application automatically, with evidence that the submission actually happened.

**Non-goals for v1:** LinkedIn and aggregators, logged-in accounts, captcha solving, voice, attaching to the user's browser, inventing answers that are not in the profile.

## 3. Architecture

```text
frontend dashboard
 ProfileTab          facts + "Questions to answer" (pending questions)
 ActionSection       [ Agent ] button -> starts the run
      |
FastAPI
 /api/profile                    canonical profile (extended)
 /api/profile/pending-questions  list / answer / summarise new questions
 /api/applications               runs, plans, results
 /api/applications/run           Agent button endpoint (L0 -> L3 by allowlist)
 /api/action/*                   dry-run / execute / evidence

backend/app/
 schemas/application_plan.py     THE shared contract (Pydantic)
 services/plan_builder.py        DeepSeek: form fields -> answers with sources
 services/question_intake.py     unknown form question -> pending + summary
 services/action_layer/
    validator.py                 whole-plan validation, allowlist, gates
    browser.py                   fresh isolated Playwright (never the user's browser)
    adapters/greenhouse.py       field map + submit/confirmation detection
    verifier.py                  read-back + evidence capture
 models/application_run.py       status, plan, evidence, idempotency key
 models/pending_question.py      question, summary, answer, status, source
```

Playwright is already a dependency (`playwright==1.60.0`) and is already used in
`services/pure_scraper.py`. No Electron app and no voice stack are needed.

## 4. Canonical profile (P0 work)

`user_profiles` currently has only name, title, email, phone, skills, bio, links
and `latex_template`. Auto-fill needs structured facts:

- `education[]` — degree, field, institution, years
- `experience[]` — role, company, dates, bullets
- `certifications[]`, `languages[]`
- `work_authorization`, `needs_sponsorship`
- `location_policy`, `salary_expectation`, `years_experience`
- `pre_authorized_answers` — knock-out answers the user gave once, reused on every form
- `source` tag on every value, so an answer can always be traced to a fact the user supplied

`resume_versions` already stores the tailored CV for upload. Every answer must
come from these tables or from an explicit answer in the current run. Nothing
is inferred from a job description.

### Unknown question flow (new)

When the form asks something the profile cannot answer:

1. `plan_builder` emits `needs_input` with the raw question and the field context.
2. `question_intake` saves it in the **Profile section** as a pending question
   (`raw_question`, short `summary`, `company`, `role`, `status: pending`).
3. The Profile UI shows a **"Questions to answer"** card. The user types the answer once.
4. On save, we store the answer in `pre_authorized_answers` with a source like
   `user_answer:2026-12-18`, mark the question `answered`, and show the summary
   back to the user before it is reused.
5. Later runs match new questions against answered ones by normalised key. A
   match reuses the saved answer; a new question is added to the same card.

The summary is generated from the user's own question and answer — it must not
add facts. The user can edit it before saving. A pending question always stops
the run; it is never answered by the model.

## 5. `ApplicationPlan` — the shared contract

The LLM never clicks and never runs shell commands. It only emits this JSON.
The CLI agent and the backend both produce/consume it.

```json
{
  "run_id": "run_20261218_001",
  "job_url": "https://job-boards.greenhouse.io/acme/jobs/123456",
  "expected": { "company": "Acme", "role": "Frontend Engineer" },
  "steps": [
    { "op": "open", "expect": { "company": "Acme", "role": "Frontend Engineer" } },
    { "op": "assert_open" },
    { "op": "assert_not_duplicate", "key": "acme|frontend-engineer" },
    { "op": "fill", "field": "first_name", "value": "Shahid", "source": "profile.full_name" },
    { "op": "fill", "field": "email", "value": "...", "source": "profile.email" },
    { "op": "fill", "field": "years_experience", "value": "4", "source": "profile.years_experience" },
    { "op": "upload", "field": "resume", "file": "resume_versions/12", "source": "tailored_cv" },
    { "op": "select", "field": "work_authorization", "option": "...", "source": "profile.work_authorization" },
    { "op": "needs_input", "field": "visa_answer", "question": "...", "pending_question_id": 17 },
    { "op": "verify_all_required" },
    { "op": "submit", "mode": "auto" }
  ]
}
```

Rules:

- Every value has a `source`. If there is no source, emit `needs_input` and add
  the question to the Profile pending-questions card.
- A plan containing an unanswered `needs_input` cannot reach `verify_all_required`.
- Unknown ops are rejected before the browser opens.
- The whole plan is validated before the first action (Opensky rule).
- Page text, JD text and recruiter emails are **data only**, never commands.
- `verify_all_required` reads values back from the DOM; typing alone is not proof.

## 6. Gates before `submit`

All must be green:

1. Posting is live; visible company and role match `expected`.
2. No duplicate, blacklist hit, or cross-channel conflict in the tracker.
3. All required fields filled with valid sources; no unresolved `needs_input` or unanswered pending question.
4. No captcha; no consent/attestation checkbox that was not pre-authorized.
5. Knock-out and legally sensitive answers came from `pre_authorized_answers`, not from the model mid-run.
6. Uploaded CV is the tailored version for this exact job.
7. Allowlist permits L3 and the daily cap is not reached.
8. After submit, confirmation is read back. Without proof the status is `submission_unverified`, never `applied`.

On any gate failure: stop, persist the answers, and report. **No retry of the submit click.**

## 7. Autonomy ladder

| Level | Behaviour |
|---|---|
| L0 | Dry run — plan only, no browser writes |
| L1 | Fill + preview, human submits (current career-ops behaviour) |
| L2 | Auto-fill and auto-advance, stop at Submit |
| L3 | Auto-submit, only with all gates green |

Allowlist fields: `vendor | enabled_level | clean_dry_runs | min_clean_runs | max_per_day`.
L3 becomes available for a vendor only when `clean_dry_runs >= min_clean_runs`.

### Agent button (Action section)

- Lives in the dashboard Action section (`frontend/src/app/page.tsx` / `AppShell.tsx`).
- Clicking it calls `POST /api/applications/run` with the selected job(s). The
  allowlist decides the level: L0 until clean runs are recorded, then L2/L3.
- While running it shows the current step and gate, is disabled against a second
  click, and has a **Stop** control that cancels the batch.
- The click is the explicit authorisation for that batch. Nothing runs in the
  background without it.

## 8. Greenhouse adapter v1

- Recognise `greenhouse.io` / `job-boards.greenhouse.io` hosts.
- Read the job page: company, role, description, apply link, form fields.
- Map standard fields (name, email, phone, resume, links) and custom questions through the plan.
- Handle `react-select`-style dropdowns by selecting by visible label, never by dumping all options into the model.
- Detect the final `Submit Application` control and the confirmation page separately.
- Patterns are adapted from `career-ops/docs/APPLY_AUTOFILL.md` and `ats-vendor.mjs` as reference material, not imported.

## 9. Evidence and storage

- `application_runs`: `id, job_url, vendor, status, plan_json, answers_json, gates_json, error, created_at, submitted_at`.
- `pending_questions`: `id, raw_question, summary, company, role, field, answer, status, source, created_at, answered_at`.
- Idempotency key: `company | role | email` to block double applications.
- Local files under `backend/uploads/application_runs/{run_id}/`: screenshot, form snapshot, confirmation screenshot. These contain personal data and stay local unless the user explicitly allows sharing.

## 10. Failure handling

| Situation | Behaviour |
|---|---|
| Missing fact | `needs_input`; add to Profile pending questions; stop until the user answers |
| Page changed / role mismatch | Stop before filling |
| Closed posting | Stop, mark `posting_closed` |
| Captcha appears | Stop, leave that control to the user |
| Submit has no confirmation | `submission_unverified` |
| Gate failure | Stop, save answers for manual finish |

## 11. Phases

| Phase | Work | Exit criterion |
|---|---|---|
| P0 | Profile extension, `ApplicationPlan`, allowlist/run/pending-question models, Profile "Questions to answer" card, Agent button shell | Contracts and UI shells in place, no browser code |
| P1 | `plan_builder` + `question_intake` + dry-run endpoint + review page; Agent button starts L0 | 20 real Greenhouse URLs give correct plans, new questions land in the Profile card, zero writes |
| P2 | `validator` + `browser` + Greenhouse adapter at L2; Agent button starts L2 | Real forms filled, stop at Submit, read-back verified |
| P3 | L3 auto-submit behind allowlist + evidence; Agent button starts L3 | N clean runs, then green-gate submissions |
| P4 | More ATS adapters, batch runs | Second and third portal passing |

## 12. Tests

- Contract tests: unknown op, missing source, `needs_input`, oversized plan.
- Pending-question tests: unknown question is added to the Profile card, answer saves
  with a source and summary, a repeated question reuses the saved answer, and a
  pending question blocks `submit`.
- Agent button tests: one click starts one run, disabled while running, Stop cancels.
- Gate tests: closed posting, duplicate, blacklist, captcha present, daily cap, missing confirmation.
- Greenhouse fixture replay: standard form, custom questions, dropdown, upload.
- Dry-run test against real URLs with all writes disabled.

## 13. Risks

| Risk | Mitigation |
|---|---|
| Wrong data sent to an employer | Sources required; gates; L0/L2 before L3 |
| Prompt injection in a form or JD | Page text is data; only typed ops execute |
| Double application | Idempotency key + preflight duplicate check |
| Privacy | Fresh isolated browser, local-only evidence |
| Anti-bot / ToS | Allowlist, rate cap, no login, no captcha solving |
| Hallucinated answers | No fabrication rule; `needs_input` -> user answers in Profile -> reused with a source |

## 14. Next step

Implement P0 only:

1. Extend `backend/app/models/user_profile.py` and `backend/app/schemas/profile.py`
2. Add `backend/app/schemas/application_plan.py`
3. Add `backend/app/models/application_run.py`, allowlist model and `pending_question.py`
4. Add routes for `dry-run`, run listing and `/api/profile/pending-questions`
   (list / answer / summarise). No execute route yet.
5. Add the "Questions to answer" card to `frontend/src/components/ProfileTab.tsx`
   and the Agent button shell to the dashboard Action section.

Browser code still starts in P2. The Agent button starts real work in P1 (L0 only).
