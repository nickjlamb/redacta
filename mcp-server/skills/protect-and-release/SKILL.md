---
name: protect-and-release
description: Work on clinical or personal text without the identifiers entering the conversation, using Redacta's protect, check_output, release and discard tools in the right order. Use when asked to summarise, rewrite, translate or draft from a clinic letter, note or record that contains patient details.
license: MIT-0
compatibility: Requires the Redacta MCP server (protect, check_output, release_to_file, discard_session).
---

# Protect, work, check, release

Redacta keeps patient identifiers out of the conversation. `protect` swaps each
identifier for a labelled token such as `[PATIENT_NAME_1]` or `[NHS_NUMBER_1]`
and keeps the mapping inside the Redacta server. You never see the original
values, and you should never need them. Work only with the tokens, and let
Redacta put the identifiers back at the end, outside the conversation.

## Steps

1. **Protect first.** Before reading, quoting or reasoning about text that may
   contain patient or personal details, call `protect` with the full text. Use
   the default categories unless the user asks for HIPAA Safe Harbor, then pass
   `categories: ["safeharbor"]`. Keep the `session_id`; you need it for every
   later step.
   - Read the `self_check` in the result. If it lists possible leftovers, tell
     the user which kinds of thing were flagged (for example "a long number")
     before you go on, and do not repeat the flagged text.
   - If the result has no `session_id`, nothing was detected. Say so, and treat
     the text as unprotected.

2. **Work on the protected text only.** Write your summary, letter or analysis
   using the tokens exactly as they appear, for example "[PATIENT_NAME_1] was
   reviewed on [DATE_1]".
   - Never guess, reconstruct or describe what a token stands for.
   - Never ask the user to tell you the original values.
   - Keep each token intact: same brackets, same label, same number. A token
     you alter cannot be restored.

3. **Check your draft.** Before releasing, call `check_output` with your draft
   and the `session_id`. If `safe` is false, an original value has appeared in
   your text: use the `sanitized_text` it returns from then on, and tell the
   user which categories leaked (never the values).

4. **Release outside the conversation.** Call `release_to_file` with the final
   text and the `session_id`. Redacta writes the re-identified version to the
   user's release folder and returns only a receipt.
   - The user may be asked to confirm. If they decline, nothing is written;
     tell them so and stop.
   - If release is not configured (no release folder), say that, give the
     user the protected text, and tell them to set a release folder
     (`REDACTA_RELEASE_DIR`). Do not offer the legacy tools as a workaround:
     `reinstate` needs a token map this session does not have, and getting
     one means `redact`, which puts every identifier into the conversation.
   - If the receipt has a `confirmation_note`, the user was not asked before
     the file was written. Tell them so in plain words.
   - Use `release_to_client` only if the user explicitly asks to see the
     restored text in the conversation and the tool is available. It puts the
     identifiers into the conversation, which is what this workflow avoids.

5. **Discard the session** with `discard_session` once the release is done.
   Sessions also expire on their own, but discarding ends the mapping at once.

6. **Report where the real details are now.** Name the released file. If the
   user pasted the original text into this conversation, say that the
   identifiers were already in the conversation before `protect` ran, and
   that Redacta protected only what happened after. Never say the identifiers
   did not reach the conversation unless the original text reached Redacta
   some other way.

## Do not

- Finish without step 5 and step 6.

- Use the legacy `redact`, `reinstate` or `self_check` tools unless the user
  asks for them by name. `redact` returns the full token map into the
  conversation.
- Paste the original text into any other tool, search or message.
- Claim the text is anonymised. Redacta pseudonymises: the identifiers can be
  restored, and it catches identifiers by pattern, so the user should review
  the result before sharing it.
