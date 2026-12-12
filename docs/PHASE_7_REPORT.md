# Phase 7 report: AI features

**Date:** 2026-12-12 · **Branch:** `claude/ai-features` (not merged; no pull request yet) · **Status:**
awaiting your review.

You asked for six AI features. All six are built, each with a fallback so nothing stops working when
AI is off, unavailable or wrong. The rule throughout: **the model reads and writes; code decides.**
Details are in `docs/ASSISTANT.md` section 8.

## Delivered

### 1. AI Estate Assistant
* Estate managers publish the estate's **rules, how to pay dues, services, contacts and security
  information** (web: the estate's Rules & info tab). Residents read it in the app (Estate → Rules & info).
* The assistant answers residents' questions from the estate's published entries and its dues
  plans. If nothing is published on the topic, it says so and points to the estate office.
* 12 new evaluation items (English and Pidgin).

### 2. AI Security Monitoring
* Residents report a **security concern** that isn't an emergency (mobile: Estate → Report a
  security concern). The panic button is unchanged and still comes first.
* **Rules sort the report at once:** fire, violence and intrusion words make it critical. AI then
  adds a category, summary and next step. It may **raise** urgency, never lower it.
* High and critical reports notify security staff straight away (critical ones also by SMS). The
  security desk shows reports live and staff acknowledge, resolve or dismiss them; resolve and
  dismiss need a note.
* Alert detail now shows **what else we know** (reports and alerts nearby in time).
* A **weekly security summary** goes to staff on Mondays. Counts come from records, and the AI text
  is used only if its numbers match them.

### 3. AI Tenant Management
* A **Renewals** page lists leases ending soon. Each row shows:
  * what the tenant owes and how late;
  * a 12-month payment record;
  * a rule-based suggestion: ready to renew, talk first, or review.
* A **briefing** card on the dashboard covers rent, arrears and renewals in a few sentences.
* **Renewal notices:** AI drafts one, and a person edits and sends it. Every notice sent is kept.
* Monday heads-up to owners and managers lists leases ending in 30 days with no notice yet.
* Assistant tool `list_renewals`.

### 4. AI Maintenance Assistant
* **"Suggest for me"** on the mobile repair form turns the description into a category, priority
  and title.
* **Danger words** (sparks, gas, flooding...) force *emergency* and show a safety tip. Plumbing,
  electrical, AC, generator, roofing and other trades are matched by rules first.
* Residents can report **faults in the estate's common areas** (street lights, gates, borehole). The
  fault is triaged automatically and staff are told by SMS. Estate admins can now manage and
  approve repairs.

### 5. AI Financial Reporting
* An **Income & expenditure** page covers a month, quarter or year, for the whole organization, one
  estate or one property. It shows:
  * cash in by source (rent, service charge, each dues plan, advance payments);
  * cash out by expense category;
  * surplus or deficit, collection rate, and what is still owed;
  * a comparison with the previous period;
  * CSV export.
* AI commentary is used only if every number checks out. The page says it is not tax or legal
  advice.
* Assistant tool `income_expenditure_report`.

### 6. AI Payment Reminders
* **New bills:** charges can now be **electricity, water or waste collection** as well as rent,
  service charge and dues. Use **Add a bill** on an active lease.
* **Automatic reminders** go out 7 days and 1 day before, on the day, then 3, 7, 14 and 30 days late.
  They now name every bill due that day ("your rent and electricity bill of NGN 115,000.00…").
  Standard wording comes in English and **Pidgin**, following the tenant's language.
* **AI wording (off by default; Settings → Organization):** the AI writes each SMS in the tenant's
  language, in a tone that fits the stage. The message is sent only if code checks pass:
  * the exact amount and the tenant's first name are present;
  * every number comes from the records;
  * the model writes no link (code adds the pay link);
  * there are no threats (eviction, police, disconnection, penalties);
  * the organization's name is added by code.

  Otherwise the standard wording goes. **Preview a reminder** shows both wordings with made-up data
  before you switch it on.

### Shared
* `AiCall` log in the admin: purpose, cost, latency and outcome of every AI call. Prompts and replies
  are not stored.
* One switch, `AI_FEATURES_ENABLED`, turns all AI features off.
* `THROTTLE_AI_SUGGEST` limits the on-demand buttons.
* Docs updated: `API.md`, `DATA_MODEL.md`, `ASSISTANT.md` (section 8), `PRIVACY_NOTICE.md`
  ("Automated checks and AI"), and `DEPLOY_RENDER.md` (Phase 7 steps).

## What was tested
* **Backend:** 327 tests pass, on SQLite. They include each feature's fallbacks:
  * AI unavailable;
  * AI answers outside the schema;
  * wrong numbers, threats and links in reminder wording;
  * urgency never lowered;
  * role checks.

  The API schema validates with 0 warnings. Migrations are checked.
* **Web:** 125 tests pass; typecheck and lint are clean.
* **Mobile:** 126 tests pass; typecheck and lint are clean.
* **Fix found on the way:** the web's copy of estate-admin permissions was missing the new repair
  rights. It is fixed, and its test passes.

## What was not tested
* **The real model.** Every test uses a labelled fake. The 18 new evaluation items haven't been run
  against Claude, and neither have the prompts for triage, digests, briefings, commentary or
  reminder wording. Run `manage.py assistant_eval` on staging after the key is set.
* **Postgres:** tests ran on SQLite.
* **Real SMS or WhatsApp delivery** of the new messages, and the WhatsApp reminder template. The
  template still has fixed wording; the new bill names appear only in SMS.
* **On devices:** the mobile screens were tested in Jest only.

## Risks and things to check
* **Pidgin wording** of the standard reminders and bill names (`light bill`, `waste (PSP) bill`)
  needs a native speaker's review. It is marked `TODO(verify)` in `backend/apps/payments/reminders.py`.
* **AI reminder wording is automatic** once switched on. The checks block wrong amounts, invented
  numbers, links and threats, but tone is judged only by the model. Preview it first, and spot-check
  the first week's messages (`ReminderLog.written_by = ai`).
* **Cost:** with AI wording on, each reminder is one AI call. Watch Admin → AI calls. The other
  features call AI once per report, draft, triage or weekly summary.
* **Security triage is advice.** A report the rules miss and the AI under-rates stays at its rule
  level. Residents are told to use the panic button in an emergency.
* **Financial reports** count cash received and spent in the period (cash basis), not invoices.

## What I need from you
1. Review the branch. Say "Continue" if you want a pull request into `main`.
2. Put the Claude key in Render (`ANTHROPIC_API_KEY`, never in chat) and set
   `ASSISTANT_PROVIDER=anthropic` on staging, then run the evaluations.
3. Ask a Pidgin speaker to check the reminder wording.
