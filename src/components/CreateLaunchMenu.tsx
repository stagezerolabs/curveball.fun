import { Menu } from "@base-ui/react/menu";
import "./createLaunchMenu.css";

function TriggerPlusIcon() {
  return (
    <svg
      className="create-launch-trigger-plus"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function TriggerChevronIcon() {
  return (
    <svg
      className="create-launch-trigger-chevron"
      width="12"
      height="12"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m5 7 5 5 5-5" />
    </svg>
  );
}

function TokenIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8.25" />
      <circle cx="12" cy="12" r="3.4" />
      <path d="M12 4.25v1.7M12 18.05v1.7M4.25 12h1.7M18.05 12h1.7" />
    </svg>
  );
}

function PerpStrategyIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 20V4" />
      <path d="m7 15 4-4 3 2 6-7" />
      <path d="M15 6h4v4" />
    </svg>
  );
}

function OptionArrowIcon() {
  return (
    <svg
      className="create-launch-option-arrow"
      width="14"
      height="14"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m7 5 5 5-5 5" />
    </svg>
  );
}

export function CreateLaunchMenu({ onChoose }: { onChoose: (route: "launch" | "pilotTeamPreview") => void }) {
  return (
    <Menu.Root>
      <Menu.Trigger className="nav-create create-launch-trigger" aria-label="Create token">
        <TriggerPlusIcon />
        Create
        <TriggerChevronIcon />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="end" sideOffset={8} collisionPadding={12} className="create-launch-positioner">
          <Menu.Popup className="create-launch-menu" aria-label="Create token">
            <div className="create-launch-menu-heading">
              <strong>Create a token</strong>
              <span>Choose how this launch works.</span>
            </div>
            <Menu.Item className="create-launch-option" onClick={() => onChoose("launch")}>
              <span className="create-launch-icon" aria-hidden="true"><TokenIcon /></span>
              <span className="create-launch-option-copy">
                <strong>Standard token</strong>
                <small>Curve launch with no strategy</small>
              </span>
              <OptionArrowIcon />
            </Menu.Item>
            <Menu.Item className="create-launch-option" onClick={() => onChoose("pilotTeamPreview")}>
              <span className="create-launch-icon create-launch-icon-perp" aria-hidden="true"><PerpStrategyIcon /></span>
              <span className="create-launch-option-copy">
                <strong>Backed by Perp</strong>
                <small>Invite-only pilot</small>
              </span>
              <OptionArrowIcon />
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
