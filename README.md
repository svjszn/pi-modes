# Pi Modes

Switch between Auto, Plan and Code in stock Pi. Pi UI and Pi Efforts are optional. The package registers two commands and the `update_plan` tool. It leaves Pi's Shift+Tab binding in place.

## Installation

With Pi installed, run the following command.

~~~sh
pi install git:github.com/svjszn/pi-modes
~~~

Restart Pi or run `/reload`. To uninstall, run `pi remove git:github.com/svjszn/pi-modes`.

## Controls

Use `/mode` to check the current mode. Press Shift+Down for the next mode or Shift+Up for the previous one. Alt+M also advances to the next mode. The shortcuts skip Code when unavailable.

- `/mode auto` returns to the session's normal tools.
- `/mode plan` starts or resumes a draft. The agent can use Pi's built-in read and search tools and save the draft. The package blocks changes, shell commands and other agent tools during planning.
- `/mode code` activates Pi's native codemode tool if available. Pi's tool selection and codemode settings still apply.

Switching away from Plan pauses the draft and lifts its restrictions. It never submits the draft for execution. The footer shows auto mode in yellow, plan mode in green and code mode in blue. New sessions start in Auto.

With Pi Memory installed, the agent can list and read notes during planning. Saving and deleting notes are blocked until you leave Plan.

Pi Agents can delegate research during planning. Child sessions can only read and search, even if an agent normally has shell access.

Pi Ask can collect answers during planning. Only explicit plan approval starts execution.

## Plan a change

1. Run `/plan <goal>` to request research, or `/plan start` to start with a blank draft.
2. Open `/plan` to review the draft. Use `/plan edit` to revise it.
3. Approve with `/plan execute` or press X in the plan screen. Use `/plan cancel` to discard the active plan.

Plans are stored under the active Pi profile by project and session. The package does not provide general tool permissions or a sandbox for third-party extensions. Removing the package removes its planning restrictions.

## Development

Use Node.js 22.19.0 or later. Pi loads the TypeScript entry point directly. The tests exercise the compiled output.

~~~sh
npm ci
npm run check
npm test
~~~
