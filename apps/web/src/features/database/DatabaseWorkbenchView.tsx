import { DatabaseConnectorDrawer } from './DatabaseConnectorDrawer';

export interface DatabaseWorkbenchViewProps {
  workspaceRoot?: string;
  onAttachToChat?: (prompt: string) => void;
}

export function DatabaseWorkbenchView({
  workspaceRoot,
  onAttachToChat,
}: DatabaseWorkbenchViewProps) {
  return (
    <DatabaseConnectorDrawer
      open
      mode="page"
      onClose={() => {}}
      workspaceRoot={workspaceRoot}
      onAttachToChat={onAttachToChat}
    />
  );
}
