# Splitgrove web portal

This GitHub Pages branch runs the [Splitgrove testing site](https://mr-ads-codes.github.io/splitgrove/), using only the separate **Splitgrove Testing** Supabase project. The [official site](https://splitgrove.com/) and release apps use the original production project and are deployed separately. No production accounts, ledger rows, or server secrets belong here.

Public registration and email delivery are not part of the testing site. Use dedicated test accounts and fabricated ledger entries. Legacy live invitation and token-hash links are routed to the official site before the testing app starts.

## Display names

New users choose a name at signup. Existing users can select **Add your name** under the desktop account name or in the mobile workspace menu. Names appear in the ledger and PDF statements, including for historical entries. Until a user sets a name, other group members see a neutral placeholder. The username remains unchanged and is used only for sign-in.

## Leaving and rejoining a group

Choose **Leave group** from the desktop group actions or the mobile workspace menu. Leaving removes access without deleting expenses, balances, or settlements. Former members cannot be added to new expense splits or payment requests. To regain access and see the same ledger history, accept a valid invitation for that group using the same account. An owner must select an active member to take over before leaving; if they return, they return as a member.

## Reviewing feedback

Signed-in members with verified email can use **Feedback** on desktop or **Complaints & suggestions** in the mobile workspace menu. The app returns a reference number for each saved submission.

Project administrators can review submissions in Supabase **Table Editor → tabwoven_private → support_feedback**. Use the reference to locate a submission, the verified `reply_to` email to respond if needed, and `status` to track review. Keep feedback in the private schema; app users are not granted read access to it.

### Feedback email notifications (production only)

New submissions are queued in Supabase even when the mail provider is unavailable. To activate sending, add these names in the project's **Vault** (never commit their values):

- `splitgrove_feedback_recipient`: the single Hostinger mailbox used as both sender and recipient.
- `splitgrove_feedback_hostinger_api_token`: create it in **Hostinger → Emails → Agentic Mail → API access**. Select only that mailbox and enable SMTP/IMAP actions, not webhook management. This is separate from Supabase Auth SMTP.

Submit a new test message and verify its reference reaches the mailbox. Check `email_state` and `email_last_result` in the private table if needed. `sent` means Hostinger accepted the email; it does not confirm inbox placement. Older messages are not emailed automatically. Transient errors retry; if the provider accepts a message but the connection drops before it responds, a retry can yield a duplicate with the same reference. A `failed` notice does not remove the underlying feedback. To retry a failed notice after resolving the problem, an administrator can reset `email_state` to `pending`, `email_attempts` to `0` and `email_after` to the current time for that reference.
