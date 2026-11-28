# Drop-off tracker for the Shopify theme

`snippets/dropoff-tracker.liquid` sends three GA4 events so the dashboard can name the
component where shoppers get stuck:

| Event | When | Fields |
|---|---|---|
| `js_error` | A JavaScript error on the page | `error_message`, `error_source` (script file, or "another site" for third-party errors), `element` clicked just before |
| `rage_click` | 3+ clicks on the same element within a second | `element` |
| `dead_click` | A click on a button, link or image after which nothing near it changed and no drawer or popup opened | `element` |

Every event also carries `page_type` (product, collection, index, ...) and `in_app`
(facebook / instagram / none). Each distinct error or element is sent once per page view,
at most 8 events per page. Visible text is cut to 30 characters with emails and long
numbers removed. Everything runs inside try/catch so it can never break the store.

Checkout runs on GoKwik's domain, so it is not covered.

## Install (Shopify admin, about 5 minutes)

1. **Online Store → Themes →** on the live theme, **⋯ → Duplicate**. Work on the copy first.
2. On the copy: **⋯ → Edit code**.
3. **Snippets → Add a new snippet**, name it `dropoff-tracker`, paste the whole file, **Save**.
4. **Layout → theme.liquid**: find `</body>` near the end and add this line just above it,
   then **Save**:

   ```liquid
   {% render 'dropoff-tracker' %}
   ```
5. **Preview** the copy, open a product page, then check GA4 **Admin → DebugView** (or
   **Reports → Realtime**): clicking a button that does nothing three times should show
   `rage_click`.
6. Publish the copy (or repeat steps 3-4 on the live theme).

## Register the fields in GA4 (once)

**Admin → Custom definitions → Create custom dimension**, scope **Event**, one per field:

| Dimension name | Event parameter |
|---|---|
| Element | `element` |
| Error message | `error_message` |
| Error source | `error_source` |
| Page type | `page_type` |
| In-app browser | `in_app` |

GA4 only reports event fields that are registered, and only from the moment they are.
