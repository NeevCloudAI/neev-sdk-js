// Public entry point for @neevcloud/sdk. Re-exports the client, resource types,
// the Sandbox handle, and the typed error hierarchy.

export { Neev } from "./client.js";
export type { NeevOptions, Scope } from "./client.js";

export { RawClient } from "./http.js";
export type { FetchLike, RawRequest } from "./http.js";

export { Sandbox } from "./sandbox.js";
export type { SnapshotWaitOptions, WaitOptions } from "./sandbox.js";

export { Agent } from "./agent.js";
export type { AgentWaitOptions } from "./agent.js";

export { SandboxConnection, SandboxFiles } from "./runtime.js";
export type {
  DownloadFileOptions,
  DownloadFileResult,
  ExecOptions,
  ExecResult,
  ExecStreamEvent,
  FileEntry,
  FileOpOptions,
  ListFilesOptions,
  ReadFileOptions,
  RemoveFileOptions,
  WatchEvent,
  WatchFilesOptions,
  WriteFileOptions,
  WriteFileResult,
} from "./runtime.js";

export type { UploadOptions } from "./upload.js";

export { Process, SandboxProcesses, Signal } from "./processes.js";
export type {
  ProcessInfo,
  ProcessLogEntry,
  ProcessLogEvent,
  ProcessLogsOptions,
  ProcessLogsPage,
  ProcessRequestOptions,
  ProcessState,
  ProcessStatus,
  ProcessStatusOptions,
  StartProcessOptions,
} from "./processes.js";

export { SandboxComputer } from "./computer.js";
export type {
  ClickOptions,
  ComputerUseBatchResult,
  ComputerUseInputResult,
  ComputerUseOptions,
  ComputerUsePoint,
  ComputerUseRegion,
  ComputerUseScreenshotData,
  ComputerUseStatus,
  ComputerUseStep,
  ComputerUseWindow,
  ComputerUseWindows,
  CoordinateSpace,
  DragOptions,
  InputOptions,
  MouseButton,
  PointerOptions,
  PositionOptions,
  Screenshot,
  ScreenshotAfterOptions,
  ScreenshotFormat,
  ScreenshotOptions,
  ScreenshotScale,
  ScreenshotScaleOptions,
  ScreenshotUnchanged,
  ScrollDirection,
  ScrollOptions,
} from "./computer.js";

export { SandboxBrowser } from "./browser.js";
export type {
  BrowserCdpEndpoint,
  BrowserOptions,
  BrowserVersion,
  ConnectPlaywrightOptions,
  PlaywrightChromium,
} from "./browser.js";

export { CodeResult, SandboxCode } from "./code.js";
export type {
  CodeContext,
  CodeContextOptions,
  CodeContextRef,
  CodeEndReason,
  CodeError,
  CodeLanguage,
  CreateCodeContextOptions,
  CreatedCodeContext,
  Execution,
  OutputMessage,
  RunCodeOptions,
} from "./code.js";

export { PtyHandle, SandboxPty } from "./pty.js";
export type {
  PtyCreateOptions,
  PtyResult,
  SandboxWebSocket,
  WebSocketFactory,
} from "./pty.js";

export { openSshTunnel } from "./ssh.js";
export type { SshTunnel, SshTunnelOptions } from "./ssh.js";

export type {
  AuditParams,
  AuditQuery,
  ExposePortOptions,
  ExposePortParams,
  GetPortUrlOptions,
  HandoffParams,
  HandoffWaitOptions,
  ListSandboxesParams,
  MetricsParams,
  MetricsQuery,
  SandboxPage,
  WaitForSnapshotParams,
} from "./resources/sandboxes.js";

export type {
  ListTemplatesParams,
  SandboxTemplatePage,
} from "./resources/templates.js";

export type { AgentPage, ListAgentsParams } from "./resources/agents.js";

export type {
  AgentTemplatePage,
  ListAgentTemplatesParams,
} from "./resources/agent-templates.js";

export type {
  AgentData,
  AgentLastCrash,
  AgentListResponse,
  AgentStatus,
  AgentTemplate,
  AgentTemplateListResponse,
  AuditAPI,
  AuditActor,
  AuditActorType,
  AuditActorUser,
  AuditDevice,
  AuditDstEndpoint,
  AuditEvent,
  AuditFile,
  AuditProcess,
  AuditResource,
  AuditStatusFilter,
  AuditTrail,
  CreateAgentParams,
  CreateSandboxParams,
  CreateSnapshotParams,
  EgressConvenience,
  EnvVar,
  MetricSeries,
  OnIdleAction,
  SandboxData,
  SandboxDesktop,
  SandboxEgressConfig,
  SandboxEgressRule,
  SandboxEgressRules,
  SandboxLabels,
  SandboxLastCrash,
  SandboxLifecycle,
  SandboxListResponse,
  SandboxMetricsResponse,
  SandboxPhase,
  SandboxPort,
  SandboxResources,
  SandboxTemplate,
  SandboxTemplateCategory,
  SandboxTemplateListResponse,
  SandboxTemplateStatus,
  HandoffData,
  HandoffStatus,
  SnapshotData,
  SnapshotListResponse,
  SnapshotStatus,
  SnapshotTrigger,
  UpdateAgentParams,
  UpdateSandboxParams,
  UpdateTimeoutParams,
} from "./types.js";

export {
  APIConnectionError,
  APIError,
  APITimeoutError,
  AuthenticationError,
  BadRequestError,
  BrowserNotRunningError,
  ComputerUseNotEnabledError,
  ConflictError,
  GoneError,
  DeadlineExceededError,
  InternalServerError,
  NeevError,
  NotFoundError,
  PermissionDeniedError,
  PreconditionFailedError,
  RateLimitError,
  ServiceUnavailableError,
  TooEarlyError,
} from "./errors.js";
export type { ApiErrorBody, ErrorCode } from "./errors.js";
