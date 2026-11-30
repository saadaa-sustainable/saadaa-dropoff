# Drop-off tracker for the Shopify theme

`snippets/dropoff-tracker.liquid` sends GA4 events so the dashboard can name the component
where shoppers get stuck, and see how far Buy 2 Get 1 baskets get:

| Event | When | Fields |
|---|---|---|
| `js_error` | A JavaScript error on the page | `error_message`, `error_source` (script file, or "another site" for third-party errors), `element` clicked just before |
| `rage_click` | 3+ clicks on the same element within a second | `element` |
| `dead_click` | A click on a button, link or image after which nothing near it changed, no drawer or popup opened and no cart request was sent | `element` |
| `cart_update_failed` | A quantity typed into the cart drawer or cart page that the cart did not apply (the box shows the new number, the cart keeps the old count 3.5 s later) | `element`, `error_message` (e.g. "typed 4, cart kept 3 units") |
| `cart_units` | The cart reached 2 or 3 units. Sent once per session for each, read from Shopify's `/cart.js` | `cart_units` (2 or 3) |

Every event also carries `page_type` (product, collection, index, ...) and `in_app`
(facebook / instagram / none). Each distinct error or element is sent once per page view,
at most 8 events per page (`cart_units` is outside that cap). Visible text is cut to 30 characters with emails and long
numbers removed. Everything runs inside try/catch so it can never break the store.

Checkout runs on GoKwik's domain, so it is not covered.

Note for the theme developer: to see cart changes the snippet wraps `window.fetch` and
`XMLHttpRequest.open`. It only watches requests to `/cart/add`, `/cart/change`, `/cart/update`
and `/cart/clear`, passes every request through unchanged, and reads `/cart.js` afterwards.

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
| Cart units | `cart_units` |

GA4 only reports event fields that are registered, and only from the moment they are.
