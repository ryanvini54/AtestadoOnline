export type CrmRole =
  | "super_admin"
  | "manager"
  | "sales_agent"
  | "support_agent"
  | "auditor";

export type CrmPermissionCode =
  | "dashboard.read"
  | "leads.read"
  | "leads.write"
  | "leads.assign"
  | "pipeline.move"
  | "inbox.read"
  | "inbox.reply"
  | "inbox.takeover"
  | "kb.read"
  | "kb.manage"
  | "ai.suggest"
  | "automations.read"
  | "automations.manage"
  | "templates.read"
  | "templates.manage"
  | "users.manage"
  | "audit.read";

export type CrmPermission = {
  id: string;
  code: CrmPermissionCode;
  role: CrmRole;
  description: string;
};

export type CrmTeam = {
  id: string;
  name: string;
  description: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CrmUser = {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: CrmRole;
  teamId: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CrmPipelineStage = {
  id: string;
  slug: string;
  name: string;
  position: number;
  isTerminal: boolean;
  isActive: boolean;
  autoEventTrigger: string | null;
  createdAt: string;
};

export type CrmCustomerStatus = "lead" | "active" | "customer" | "inactive" | "unsubscribed";

export type CrmLead = {
  id: string;
  leadCode: string;
  name: string | null;
  whatsappE164: string | null;
  email: string | null;
  source: string;
  acquisitionCampaign: string | null;
  currentStageId: string;
  assignedUserId: string | null;
  communicationPermission: boolean;
  communicationPreference: "whatsapp" | "email" | "none";
  customerStatus: CrmCustomerStatus;
  lastCompletedStep?: number | null;
  lastCompletedStepLabel?: string | null;
  sessionRef?: string | null;
  lastInteractionAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CrmLeadRequestRef = {
  id: string;
  leadId: string;
  coreRequestRef: string;
  requestStatusSummary: string;
  paymentStatusSummary: "pending" | "paid" | "expired" | "failed" | "refunded";
  daysRequested: number | null;
  amountCents: number | null;
  lastSyncedAt: string;
};

export type CrmLeadEvent = {
  id: string;
  eventId: string;
  leadId: string;
  eventType: string;
  source: string;
  metadata: Record<string, unknown>;
  processingStatus: "received" | "processed" | "ignored" | "failed";
  occurredAt: string;
  createdAt: string;
};

export type CrmAssignment = {
  id: string;
  leadId: string;
  fromUserId: string | null;
  toUserId: string;
  assignedByUserId: string | null;
  reason: string;
  createdAt: string;
};

export type CrmConversationStatus =
  | "open"
  | "waiting_human"
  | "ai_active"
  | "resolved"
  | "closed";

export type CrmConversation = {
  id: string;
  leadId: string;
  channel: "whatsapp_cloud" | "whatsapp_click_to_chat" | "whatsapp_twilio_bsp";
  externalPhoneE164: string;
  status: CrmConversationStatus;
  assignedUserId: string | null;
  aiPaused: boolean;
  aiPausedReason: string | null;
  aiPausedAt: string | null;
  lockedByUserId: string | null;
  labels?: string[];
  unreadCount?: number;
  lastMessageAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CrmMessage = {
  id: string;
  conversationId: string;
  providerMessageId: string | null;
  direction: "inbound" | "outbound";
  senderType: "customer" | "human_agent" | "ai_agent" | "automation" | "system";
  senderUserId: string | null;
  messageType: "text" | "template" | "interactive";
  contentText: string;
  templateName: string | null;
  deliveryStatus: "queued" | "sent" | "delivered" | "read" | "failed";
  failureReason: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
};

export type CrmInternalNote = {
  id: string;
  leadId: string;
  conversationId: string | null;
  authorUserId: string;
  noteText: string;
  createdAt: string;
};

export type CrmTemplate = {
  id: string;
  name: string;
  category: "utility" | "marketing" | "support" | "remarketing";
  channel: "whatsapp_cloud";
  metaTemplateName: string | null;
  metaLanguage: string;
  metaStatus: "draft" | "pending" | "approved" | "rejected";
  bodyText: string;
  variables: string[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CrmContactPreference = {
  id: string;
  leadId: string;
  whatsappOptIn: boolean;
  remarketingOptIn: boolean;
  preferredChannel: "whatsapp" | "email" | "none";
  consentSource: string | null;
  consentUpdatedAt: string | null;
  optOutAt: string | null;
};

export type CrmSuppressionEntry = {
  id: string;
  channel: "whatsapp" | "email";
  identifierHash: string;
  reason: "user_opt_out" | "bounce" | "blocked" | "lgpd_erasure";
  sourceEventId: string | null;
  createdAt: string;
};

export type CrmAutomation = {
  id: string;
  name: string;
  description: string;
  triggerEvent: string;
  waitMinutes: number;
  conditions: {
    requireCommunicationPermission: boolean;
    excludeCompletedRequest: boolean;
    excludePaidRequest: boolean;
    excludeOptedOut: boolean;
    stageSlugs?: string[];
  };
  actions: Array<{
    type: "send_whatsapp_template" | "create_followup_task";
    templateName?: string;
    taskNote?: string;
  }>;
  maxRunsPerLead: number;
  cooldownHours: number;
  isActive: boolean;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CrmAutomationRun = {
  id: string;
  automationId: string;
  leadId: string;
  requestRef: string | null;
  triggerEventId: string;
  status:
    | "scheduled"
    | "waiting"
    | "cancelled_by_stop_condition"
    | "executed"
    | "skipped_suppression"
    | "failed";
  scheduledFor: string;
  executedAt: string | null;
  cancelReason: string | null;
  messageId: string | null;
  deliveredAt: string | null;
  responseReceivedAt: string | null;
  resumedAt: string | null;
  attributedConversionAt: string | null;
  createdAt: string;
};

export type CrmIntegration = {
  id: string;
  provider: "meuatestado_core" | "meta_whatsapp_cloud" | "llm_gateway";
  status: "active" | "inactive" | "degraded";
  configPublic: Record<string, string | boolean | number>;
  lastHealthcheckAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CrmAuditLog = {
  id: string;
  actorUserId: string | null;
  actorType: "user" | "system" | "ai" | "webhook";
  action: string;
  resourceType: string;
  resourceId: string;
  ipHash: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type CrmKbCategory =
  | "services"
  | "pricing"
  | "plans"
  | "policies"
  | "faq"
  | "instructions"
  | "refunds"
  | "support";

export type CrmKbArticle = {
  id: string;
  slug: string;
  category: CrmKbCategory;
  title: string;
  keywords: string[];
  contentMd: string;
  isApproved: boolean;
  version: number;
  updatedByUserId: string | null;
  updatedAt: string;
};

export type CrmStoreShape = {
  teams: CrmTeam[];
  users: CrmUser[];
  permissions: CrmPermission[];
  pipelineStages: CrmPipelineStage[];
  leads: CrmLead[];
  leadRequestRefs: CrmLeadRequestRef[];
  leadEvents: CrmLeadEvent[];
  assignments: CrmAssignment[];
  conversations: CrmConversation[];
  messages: CrmMessage[];
  internalNotes: CrmInternalNote[];
  templates: CrmTemplate[];
  contactPreferences: CrmContactPreference[];
  suppressionList: CrmSuppressionEntry[];
  automations: CrmAutomation[];
  automationRuns: CrmAutomationRun[];
  integrations: CrmIntegration[];
  auditLogs: CrmAuditLog[];
  kbArticles: CrmKbArticle[];
  revokedSessionHashes: string[];
};
