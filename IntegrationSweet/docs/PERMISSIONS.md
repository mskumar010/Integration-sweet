# Permissions Rationale

| Permission / Host | Type | Justification |
| :--- | :--- | :--- |
| `storage` | API Permission | Persists user preferences (drawer state, theme, log level, trace keep-alive timestamp, tenant customization, recent history, and MVP plugin settings) across browser sessions. |
| `https://*.hana.ondemand.com/*` | Host Permission | Required to inject content scripts on SAP BTP Cloud Integration / Integration Suite tenants, inspect active tab URLs from the extension popup without requesting broad `tabs` permission, and make same-origin OData/Operations API calls. |
| `https://*.platform.sapcloud.cn/*` | Host Permission | Required for the same content-script, popup active-tab URL inspection, and same-origin API functionality on SAP BTP Cloud Integration tenants in the SAP China Cloud region. |
