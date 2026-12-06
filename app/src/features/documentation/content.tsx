import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useActiveServer } from '@/api/ServersProvider'

export interface DocumentationTopic {
  id: string
  category: string
  title: string
  summary: string
  content: ReactNode
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-base font-semibold">{title}</h3>
      <div className="flex flex-col gap-3 text-sm leading-relaxed text-muted">{children}</div>
    </section>
  )
}

function Steps({ children }: { children: ReactNode }) {
  return <ol className="list-decimal space-y-2 pl-5 marker:font-mono marker:text-muted">{children}</ol>
}

function Bullets({ children }: { children: ReactNode }) {
  return <ul className="list-disc space-y-2 pl-5 marker:text-muted">{children}</ul>
}

function Note({ title, children }: { title: string; children: ReactNode }) {
  return (
    <aside role="note" className="rounded-sm border border-line bg-paper p-4">
      <h4 className="mb-1 font-mono text-xs font-semibold tracking-wider text-ink uppercase">{title}</h4>
      <div className="text-sm leading-relaxed text-muted">{children}</div>
    </aside>
  )
}

const linkClass = 'font-semibold text-ink underline underline-offset-2'

function ApiReferenceLinks() {
  const active = useActiveServer()
  if (!active) return <p>Connect to a server to open its API reference.</p>

  return (
    <Bullets>
      <li>
        <a className={linkClass} href={active.api.url('/docs')} target="_blank" rel="noreferrer">
          Interactive API docs
        </a>
      </li>
      <li>
        <a
          className={linkClass}
          href={active.api.url('/openapi.json')}
          target="_blank"
          rel="noreferrer"
        >
          OpenAPI specification (JSON)
        </a>
      </li>
    </Bullets>
  )
}

export const DOC_TOPICS: DocumentationTopic[] = [
  {
    id: 'overview',
    category: 'First steps',
    title: 'Getting started',
    summary: 'Understand the app’s basic workflow and where to begin.',
    content: (
      <>
        <Section title="What Compose Build does">
          <p>
            Compose Build is a desktop and web app for tracking software work on one or more
            Compose servers. Use it to organize projects, create work items, follow their runs,
            review approval gates, and inspect the activity that was recorded.
          </p>
          <p>
            A server contains projects. Each project has a work queue, configuration, and a
            foundation that guides feature and bug work. Your active server and selected project
            appear in the app header.
          </p>
        </Section>
        <Section title="From project setup to completed work">
          <Steps>
            <li>Connect to a server and open a project.</li>
            <li>Review the project dashboard, or complete project setup if this is a new project.</li>
            <li>Create or import a work item, then queue it or start its run.</li>
            <li>Follow the run and respond when it pauses for a decision.</li>
            <li>Use Audit and the item activity to understand what happened.</li>
          </Steps>
        </Section>
        <Note title="Find your way around">
          On desktop, use the server and project switchers in the header. Advisory Tour and Documentation
          are in the main menu; Audit and configuration options are grouped under Advanced. On
          narrower desktop windows, Documentation and Advanced destinations move into More. The
          mobile Menu lists Audit, Documentation, and Settings. Workflows are left out on mobile
          because the workflow viewer needs a wider screen.
        </Note>
      </>
    ),
  },
  {
    id: 'connect',
    category: 'First steps',
    title: 'Connect to a server',
    summary: 'Add a Compose server, sign in, and choose where to work.',
    content: (
      <>
        <Section title="Add a server">
          <Steps>
            <li>Open the server switcher in the header and choose Add server. If no server has been added, the app opens Connect automatically.</li>
            <li>Enter the Compose server URL and add it. The app checks the server before saving it.</li>
            <li>If sign-in is enabled, choose Sign in and complete the sign-in flow in the browser.</li>
            <li>Choose Open to make a server active. Switching servers changes the projects and activity shown in the app.</li>
          </Steps>
        </Section>
        <Section title="Switch, rename, or remove a server">
          <p>
            Choose Manage servers from the server switcher to open Connect. The Connect screen
            lists saved servers and their connection and sign-in state. From a server row you can
            open it, sign in or out, rename it, or remove it. Sign-in is kept separately for each
            server.
          </p>
        </Section>
        <Note title="If a server needs sign-in">
          If your session expires, the app shows a sign-in prompt. Sign in again to continue; your
          current page is retained where possible.
        </Note>
      </>
    ),
  },
  {
    id: 'projects',
    category: 'Project setup',
    title: 'Projects',
    summary: 'Register repositories and open their project dashboards.',
    content: (
      <>
        <Section title="Open an existing project">
          <p>
            The Projects screen lists repositories registered with the active server. Each card
            summarizes its queue, items needing attention, and spend for the selected date range.
            Above the project cards, the All projects overview shows server-wide KPIs and a
            horizontal activity heatmap of Features and Bugs created in the selected date range
            alongside the other metrics, with activity counts inside each square. It shows daily
            squares for ranges up to 14 days, weekly totals through 84 days, then up to 7
            longer-range periods. The heatmap tracks work-item creation,
            not Git commits; spend remains on each project card. Select the project name or Open
            to view its dashboard.
          </p>
        </Section>
        <Section title="Register a project">
          <Steps>
            <li>Choose New project. You need the Admin role to register a project.</li>
            <li>Enter a project name and choose an existing repository path on the server or a Git URL for the server to clone.</li>
            <li>Add optional stack tags and a description. These details are stored on this device, not on the Compose server.</li>
            <li>Start Brainstorming to discuss the design. Approving its summary automatically hands the project to the Fidelity Foundation before backlog setup can continue.</li>
          </Steps>
        </Section>
        <Note title="Repository paths">
          An existing path is on the server machine, not on your own computer. If the repository
          is not already available there, use a Git URL.
        </Note>
      </>
    ),
  },
  {
    id: 'foundation',
    category: 'Project setup',
    title: 'Fidelity Foundation',
    summary: 'Create or update the project guidance used by future work.',
    content: (
      <>
        <Section title="Create the Fidelity Foundation">
          <p>
            During project setup, Brainstorming lets you discuss the project with the architect agent.
            Describe what you want to build, answer follow-up questions, and attach files from your
            computer when they provide useful context. The agent produces a design summary for
            review.
          </p>
          <p>
            Approving the summary automatically hands it to the Fidelity Foundation. Fidelity Consolidation drafts
            project documents and groups any questions in the Brainstorming conversation; answer them
            there, then explicitly run Validate and review the verdict. Merging requires an eligible
            approval role and a current PASS verdict.
          </p>
        </Section>
        <Section title="Review or update Fidelity Foundation">
          <p>
            From a project dashboard, choose Brainstorming to open the Fidelity Foundation
            workspace. Brainstorming and Fidelity Consolidation share one conversation; Run history remains separate.
            The document rail shows Fidelity Consolidation documents only, grouped into Published and Working
            files. Published documents reflect the default branch; Working documents can contain
            newer changes not yet published.
          </p>
          <p>
            Use Brainstorming to revisit design decisions; approving the summary automatically starts
            the Fidelity Foundation refresh. The document rail lets you inspect generated files;
            it is not a general-purpose document editor. Validate and merge remain explicit
            actions.
          </p>
        </Section>
        <Note title="Fidelity Consolidation questions">
          The grouped questions appear in the shared conversation. Select an unanswered free-text
          question to answer it there; the Fidelity Foundation resumes when you send the answer.
        </Note>
      </>
    ),
  },
  {
    id: 'dashboard',
    category: 'Project dashboard',
    title: 'Dashboard and queue',
    summary: 'Find work that needs action and filter the project queue.',
    content: (
      <>
        <Section title="Find and filter work">
          <p>
            The project dashboard summarizes work by status, highlights items that need attention,
            and shows the queue. Toggle statuses independently to choose which items to show. All
            selects every status; completed items are off initially. The Action needed filter shows
            the count of items requiring action from your role and enables their statuses when
            selected. Combine it with status, type, and search filters, or clear filters to start
            over.
          </p>
          <p>
            The date range in the header filters time-based activity and spend where those are
            shown. A project with no work items can start with New / Import.
          </p>
        </Section>
        <Section title="Open an item and choose an action">
          <p>
            Select an item key or title to open its details. Available actions depend on its state:
            for example, an unstarted item can be started, a running item can be paused, and an
            item waiting for input can be resumed or answered.
          </p>
        </Section>
        <Section title="Get notified when work needs you">
          <p>
            Advisory Tour in the header lists work that needs you. The desktop app sends an operating
            system notification when new actionable work appears while its window is not focused;
            while it is focused, it shows an in-app toast instead. Existing items are not announced
            at startup or when you switch servers. The web app keeps the Advisory Tour list but does not
            send operating system notifications.
          </p>
          <Note title="Operating system settings">
            Your operating system's notification settings can suppress desktop alerts. Advisory Tour
            remains available in the app either way.
          </Note>
        </Section>
        <Note title="Keep context">
          Use the project switcher to move between repositories. Use the date range control to
          focus the dashboard on a period without changing the selected project.
        </Note>
      </>
    ),
  },
  {
    id: 'work-items',
    category: 'Work items and runs',
    title: 'Create or import work',
    summary: 'Create a feature or bug, or bring backlog issues into the queue.',
    content: (
      <>
        <Section title="Create a feature or bug">
          <Steps>
            <li>From a project dashboard, choose New / Import and select Create.</li>
            <li>Choose Feature or Bug, then enter a title and a specification or acceptance criteria. These two fields are required.</li>
            <li>Review the selected workflow. It defaults to the project's workflow for that item type.</li>
            <li>Choose an engine, priority, and any inputs offered by the workflow.</li>
            <li>Choose Just Create to save it as Pending without queuing or running it, Create &amp; Queue to schedule it when capacity is free, or Create &amp; Start Run to start it immediately.</li>
            <li>Use Remove from Queue on a queued item to keep it Pending without scheduling it.</li>
          </Steps>
        </Section>
        <Section title="Import backlog issues">
          <p>
            Choose Import from upstream, select a provider or configured Web hook, and search by
            issue key or title. Select the items to import and choose their start mode. The
            imported items appear in the project queue. Server administrators configure Web
            hooks and credentials in the server configuration.
          </p>
        </Section>
        <Note title="Before starting a bug">
          Some workflows run the project's test command. If one is required but missing, a
          Superuser must add it in Project settings before the run can start.
        </Note>
        <Note title="Backlog connection status">
          A provider marked Not connected is not reading from that external service. If Sample
          data is also shown, the server supplied made-up issues for trying the import flow; they
          are not live backlog data.
        </Note>
      </>
    ),
  },
  {
    id: 'runs-gates',
    category: 'Work items and runs',
    title: 'Follow runs and answer gates',
    summary: 'Track a run, review its changes, and respond when it pauses.',
    content: (
      <>
        <Section title="Track a run’s progress">
          <p>
            Open a work item to see its current status, workflow stepper, live step log, evidence,
            changed files, and activity. The available controls change with the item's state and
            your project role. Depending on the state, you may be able to Start, Pause, Resume,
            Retry, Relaunch, or Abort a run.
          </p>
        </Section>
        <Section title="Review a decision request">
          <Steps>
            <li>Open the item marked as needing your decision.</li>
            <li>Read the gate request and proposed resolutions. Review the files changed by the step before deciding.</li>
            <li>Choose one of the responses shown at the gate. Add an optional note when more context is useful.</li>
            <li>If the action is disabled, read its tooltip; your role may not allow that decision.</li>
          </Steps>
        </Section>
        <Section title="Continue when a run needs Foundation input">
          <p>
            Brainstorming messages and Fidelity Consolidation questions are answered in the project's setup or
            Foundation workspace, not on the work item's run page. Use the link shown on the item
            to open the right place.
          </p>
        </Section>
        <Note title="Mobile review">
          On a phone, the run page uses a vertical timeline and keeps gate decisions in a sticky
          action area. The detailed step log and authoring controls are intended for a wider
          screen.
        </Note>
      </>
    ),
  },
  {
    id: 'files-activity',
    category: 'Work items and runs',
    title: 'Files and activity',
    summary: 'Review changed files and follow what happened on a work item.',
    content: (
      <>
        <Section title="Review changed files">
          <p>
            A work item page lists files changed during its run. Select a file to open the file
            viewer and inspect its contents or diff where available. At a gate, select a changed
            file path in the review to inspect it before deciding. Foundation documents are
            available in the project Foundation workspace.
          </p>
        </Section>
        <Section title="Follow the item’s history">
          <p>
            The item activity combines run events with recorded actions such as starting work or
            answering a gate. Use it to follow the sequence for one item; use Audit when you need
            to filter actions across projects or people.
          </p>
          <p>
            Where offered, View Traceability opens the structured traceability data for the item.
          </p>
        </Section>
      </>
    ),
  },
  {
    id: 'workflows',
    category: 'Configuration and review',
    title: 'Workflows',
    summary: 'See what a workflow does and which one a project uses.',
    content: (
      <>
        <Section title="See what a workflow does">
          <p>
            Open Config, then Workflows, to view workflows installed on the active server. Select
            a workflow and use Visual Builder, Split View, or YAML to inspect its steps, inputs,
            gates, and definition.
          </p>
        </Section>
        <Section title="Choose default workflows for a project">
          <p>
            Project settings choose the default workflow for features and bugs. A work item can
            use another available workflow when it is created. The workflow picker explains the
            selected workflow where a description is available.
          </p>
        </Section>
        <Note title="Read-only">
          The workflow screen is a viewer. Editing, adding steps, and Save &amp; Publish are not
          available in the current app because the server does not provide those operations.
        </Note>
      </>
    ),
  },
  {
    id: 'audit',
    category: 'Configuration and review',
    title: 'Audit',
    summary: 'Search and export recorded actions across projects.',
    content: (
      <>
        <Section title="Search the audit log">
          <p>
            Open <Link to="/audit" className={linkClass}>Audit</Link> from the header. Filter by
            project, person, action, or work item; text filters update after you finish typing.
            Use the date range control and page controls to narrow the results.
          </p>
        </Section>
        <Section title="Export filtered entries">
          <p>
            Choose Export CSV to download the entries matching the current filters. If there are
            no results, clear or adjust the filters and try again.
          </p>
        </Section>
        <Note title="Who can see entries">
          Admins can see every entry. Other users see their own entries and entries from projects
          where they are Superuser.
        </Note>
      </>
    ),
  },
  {
    id: 'roles-settings',
    category: 'Configuration and review',
    title: 'Roles and settings',
    summary: 'See who can do what and change project or server settings.',
    content: (
      <>
        <Section title="Project roles">
          <Bullets>
            <li><strong>Member:</strong> start, resume, and abort runs; start builds; answer Fidelity Consolidation questions; and send Brainstorming messages.</li>
            <li><strong>Tech lead:</strong> Member actions plus approvals, including gate decisions and Fidelity Consolidation approval or merge.</li>
            <li><strong>Superuser:</strong> Tech lead permissions plus project settings, member management, and project audit visibility.</li>
            <li><strong>Admin:</strong> server-wide access, including registering projects and assigning Superusers.</li>
          </Bullets>
          <p>
            Each role includes the permissions below it. Everyone signed in can read every
            project. Actions that your role cannot perform are disabled and explain the required
            role when you focus or hover their tooltip.
          </p>
        </Section>
        <Section title="Project settings">
          <p>
            Open a project's Config menu and choose Project settings. Depending on your role, you
            can review members and roles, test command, allowed tools, default engine, and the
            feature and bug workflows.
          </p>
        </Section>
        <Section title="Server settings">
          <p>
            Open Config and choose Server settings to review server health and run capacity.
            Admins can change the number of runs the server may execute at once.
          </p>
        </Section>
        <p>
          <Link to="/settings" className={linkClass}>Open server settings</Link>
        </p>
      </>
    ),
  },
  {
    id: 'mobile',
    category: 'Mobile and help',
    title: 'Using Compose Build on mobile',
    summary: 'Review work on a phone and see when you need a wider screen.',
    content: (
      <>
        <Section title="What you can do on a phone">
          <p>
            The mobile companion focuses on the project queue and following work: status cards,
            work item cards, a vertical run timeline, file and activity views, and gate decisions.
            Use the Menu for projects, Audit, Documentation, and Settings.
          </p>
        </Section>
        <Section title="When to switch to a wider screen">
          <p>
            Creating or editing work items, project setup, and the workflow builder need more
            space and are not available in the phone layout. Open Compose Build in a desktop app
            window or a wider browser window to use those screens.
          </p>
        </Section>
      </>
    ),
  },
  {
    id: 'troubleshooting',
    category: 'Mobile and help',
    title: 'Troubleshooting and current limits',
    summary: 'Fix common problems and check what the app does not support yet.',
    content: (
      <>
        <Section title="Common problems and fixes">
          <Bullets>
            <li><strong>Can't see a project or action?</strong> Check the active server and project. A disabled action usually includes a tooltip explaining the required role.</li>
            <li><strong>A bug will not start?</strong> Check whether its workflow requires a test command; a Superuser can set one in Project settings.</li>
            <li><strong>No backlog issues appear?</strong> The provider may not be connected. Sample data is clearly labeled and is not fetched from Jira, Azure DevOps, or GitHub.</li>
            <li><strong>A run is waiting for input?</strong> Open the item and follow its link to project setup or Foundation if it is waiting for Brainstorming or Fidelity Consolidation.</li>
            <li><strong>A screen failed to load?</strong> Read the displayed error and use its retry action when available. Check with your server administrator if the server is unreachable.</li>
          </Bullets>
        </Section>
        <Section title="What the app does not support yet">
          <Bullets>
            <li>Workflows can be inspected but not edited or published.</li>
            <li>Backlog providers marked Not connected do not access the external tracker; sample issues are illustrative only.</li>
            <li>Merge danger, blast radius, and test-matrix scores on completed items are placeholders.</li>
            <li>Stack tags and project descriptions are kept on this device.</li>
          </Bullets>
        </Section>
      </>
    ),
  },
  {
    id: 'api-reference',
    category: 'Reference',
    title: 'API reference',
    summary: 'Explore the active server’s API docs or open its OpenAPI specification.',
    content: (
      <>
        <Section title="Active server API">
          <p>
            The interactive reference and machine-readable specification are served by the
            currently selected Compose server. The links open in your browser.
          </p>
          <ApiReferenceLinks />
        </Section>
      </>
    ),
  },
]

export const DEFAULT_DOCUMENTATION_TOPIC = 'overview'
