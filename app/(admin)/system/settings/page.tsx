import OperationalControlsWorkspace from "@/components/admin/operational-controls-workspace";
import ProfilePage from "@/components/admin/profile-page";
import ProfileWorkspaceSummary from "@/components/admin/profile-workspace-summary";
export default function SettingsRoute(){return <div className="space-y-6"><ProfileWorkspaceSummary/><ProfilePage/><OperationalControlsWorkspace module="settings"/></div>}
