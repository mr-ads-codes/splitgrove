# Splitgrove web portal

This is the browser app for [Splitgrove](https://mr-ads-codes.github.io/splitgrove/), hosted on GitHub Pages. The repository also includes related migrations and tests; no production rows or deployment credentials belong here.

## Reviewing feedback

Signed-in members with verified email can use **Feedback** on desktop or **Complaints & suggestions** in the mobile workspace menu. The app returns a reference number for each saved submission.

Project administrators can review submissions in Supabase **Table Editor → tabwoven_private → support_feedback**. Use the reference to locate a submission, the verified `reply_to` email to respond if needed, and `status` to track review. The form does not send automatic emails. Keep feedback in the private schema; app users are not granted read access to it.
