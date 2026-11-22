# Permissions Rationale

| Permission / Host | Type | Justification |
| :--- | :--- | :--- |
| `storage` | API Permission | Persists user preferences (drawer state, theme selection, log level) across browser sessions. |
| `https://*.hana.ondemand.com/*` | Host Permission | Required to run content scripts on SAP BTP Cloud Integration tenant workspaces and fetch telemetry/log data. |
| `https://*.platform.sapcloud.cn/*` | Host Permission | Required to run content scripts on SAP BTP Cloud Integration tenant workspaces in SAP China Cloud region. |
