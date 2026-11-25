# Apps

**Apps** connects your accounts (Gmail, Slack, GitHub, Airtable, Jira, Shopify, an OpenAI-style API) for workflow steps. Agents do not use these; a workflow does, with no agent in between. Tokens are kept in ERZA's vault and never appear in a workflow, a run or an export.

## Connect a service that signs in with your browser

1. Search or filter by category, and open the service.
2. Under **Connect**, follow the numbered guide to register ERZA as an app with the service. It shows the exact **Redirect address** to paste (press **Copy**).
3. Paste the **Client ID** and **Client secret** and press **Save the app**.
4. Tick what ERZA may use (only the permissions those actions need are asked for), then press **Connect**. Finish in the browser tab that opens, then come back.

The account shows **Connected**, what it is allowed to do, and when its token runs out. **Connect again** appears when the token could not be renewed. **Disconnect** revokes the token at the service where it can and forgets it.

## Connect a service with a key or login

Open the service, fill in the key (or username and password, and the setting it names, such as a shop address), and press **Connect**. **Test** checks that the service accepts it.

## Where an account may be used

Each connected account shows **Usable in**: every project, or the ones you chose. **Change** edits it. A workflow bound to a project cannot be published with an account that is not usable there, and a step refuses it when it runs. A workflow with no project can use only accounts usable everywhere.

## Start workflows from a service

A service that sends events shows an address and asks for its signing secret; save it, then give the address to the service. Services without events are checked on an interval. See `docs/technical/connections.md`.

## Import a service

Under **Import a service from an OpenAPI description**, give an address or paste the JSON, press **Preview the service**, read what was found, then **Save this service**. Operations that change something start as **Asks first**.

In the workflow builder, each service's actions and events are in the steps panel under the service's name; a service you have not connected says **not connected yet** next to its name. In a service step, **Account** lists your accounts for that service; with none, **Connect Gmail** (or the service's name) opens Apps on that service. A step whose account is missing says so in Problems with **Open Apps to connect**.
