export type PlanStatus = "DRAFT" | "GENERATED" | "APPROVED" | "ARCHIVED";
export type ArrangementType = "ROW" | "TABLE";
export type Priority = "HIGH" | "MEDIUM";
export type RsvpStatus = "ACCEPTED" | "DECLINED" | "PENDING";
export type SeatType = "WARM" | "COLD" | "UNKNOWN";
export type SeparationScope = "ROW" | "TABLE";

export interface PlanSummary {
  plan_id: number;
  plan_name: string;
  plan_no: string;
  arrangement_type: ArrangementType;
  total_guests: number;
  total_capacity: number;
  section_count: number;
  status: PlanStatus;
  guest_count: number;
  accepted_guest_count?: number;
  pending_guest_count?: number;
  declined_guest_count?: number;
  assigned_count: number;
  unit_count: number;
  created_at: string;
  updated_at: string;
}

export interface WorkspacePlan {
  plan_id: number;
  plan_name: string;
  plan_no: string;
  arrangement_type: ArrangementType;
  total_guests: number;
  unit_count: number;
  seats_per_unit: number;
  total_capacity: number;
  section_count: number;
  status: PlanStatus;
  accessibility_config_source: "DEFAULT" | "ORGANISER";
  created_at?: string;
  updated_at?: string;
}

export interface WorkspaceGuest {
  guest_id: number;
  name: string;
  group_id: string | null;
  age: number | null;
  priority: Priority;
  rsvp_status?: RsvpStatus;
  mobile_number: string | null;
  accessibility_required: boolean;
  warm_seat_requirement: boolean;
}

export interface WorkspaceSeat {
  seat_id: number;
  seat_number: number;
  is_accessible: boolean;
  seat_type: SeatType;
  assigned_guest_id: number | null;
}

export interface WorkspaceUnit {
  unit_id: number;
  unit_number: number;
  unit_type: ArrangementType;
  section_number: number;
  capacity: number;
  seats: WorkspaceSeat[];
}

export interface WorkspaceAssignment {
  assignment_id: number;
  guest_id: number;
  seat_id: number;
  source: "AUTO" | "MANUAL";
  is_locked: boolean;
}

export interface SeparationRule {
  rule_id: number;
  g1_id: string;
  g2_id: string;
  separation_scope: SeparationScope;
  rule_strength: "HARD";
}

export interface WorkspaceData {
  plan: WorkspacePlan;
  guests: WorkspaceGuest[];
  units: WorkspaceUnit[];
  assignments: WorkspaceAssignment[];
  separation_rules: SeparationRule[];
}

export interface GuestPreviewRow {
  row_number: number;
  name: string;
  age: number | null;
  priority: Priority;
  rsvp_status?: RsvpStatus;
  group_id: string | null;
  mobile_number: string | null;
  accessibility_required: boolean;
  warm_seat_requirement: boolean;
}

export interface GuestRowError {
  row: number;
  field: string;
  message: string;
}

export interface PreviewSeparationRule {
  g1_id: string;
  g2_id: string;
}

export interface GuestPreviewResponse {
  success: boolean;
  total_rows: number;
  valid_count: number;
  error_count: number;
  detected_columns: string[];
  errors: GuestRowError[];
  separation_rules?: PreviewSeparationRule[];
  guests: GuestPreviewRow[];
}

export interface CreatePlanPayload {
  plan_name: string;
  plan_no?: string;
  arrangement_type: ArrangementType;
  section_count: number;
  row_count?: number;
  seats_per_row?: number;
  table_count?: number;
  seats_per_table?: number;
}

export interface CreatePlanResponse {
  success: boolean;
  message: string;
  plan_id: number;
  plan_no: string;
  total_guests: number;
  total_capacity: number;
  unit_count: number;
  separation_rule_count?: number;
}

export interface SeatSnapshot {
  seat_id: number;
  unit_number: number;
  seat_number: number;
  label: string;
}

export interface AssignmentComparisonRow {
  guest_id: number;
  guest_name: string;
  group_id: string | null;
  priority: Priority | string;
  previous_seat: SeatSnapshot | null;
  new_seat: SeatSnapshot | null;
  status: "LOCKED" | "UNCHANGED" | "MOVED" | "NEWLY_ASSIGNED";
  reason: string;
}

export interface DiagnosticCheck {
  code: string;
  title: string;
  status: "PASS" | "WARN" | "FAIL";
  detail: string;
}

export interface DeletePlanResponse {
  success: boolean;
  plan_id?: number;
  deleted_storage_files?: number;
  failed_storage_files?: Array<{
    storage_key: string;
    storage_provider: string;
    error: string;
  }>;
  storage_cleanup_complete?: boolean;
  warning?: string;
}

export interface RsvpAmbiguity {
  row: number;
  guest_name: string;
  field: "mobile_number" | "name_group";
  message: string;
  candidate_guest_ids: number[];
}

export interface RsvpGuestUpdateItem {
  guest_id: number;
  matched_by: "mobile_number" | "name_group";
  name: string;
  group_id: string | null;
  age: number | null;
  priority: Priority;
  rsvp_status: RsvpStatus;
  previous_rsvp_status: RsvpStatus;
  mobile_number: string | null;
  accessibility_required: boolean;
  warm_seat_requirement: boolean;
  changes: string[];
}

export interface RsvpGuestAddItem {
  name: string;
  group_id: string | null;
  age: number | null;
  priority: Priority;
  rsvp_status: RsvpStatus;
  mobile_number: string | null;
  accessibility_required: boolean;
  warm_seat_requirement: boolean;
}

export interface RsvpGuestUnchangedItem {
  guest_id: number;
  name: string;
  group_id: string | null;
  rsvp_status: RsvpStatus;
  source: "in_upload" | "retained_absent";
}

export interface RsvpPreviewResponse {
  success: boolean;
  can_commit: boolean;
  plan_id: number;
  plan_name: string;
  arrangement_type: ArrangementType;
  seats_per_unit: number;
  detected_columns: string[];
  total_rows_in_file: number;
  summary: {
    to_update_count: number;
    to_add_count: number;
    unchanged_in_upload_count: number;
    retained_absent_count: number;
    total_unchanged_count: number;
    error_count: number;
    ambiguity_count: number;
    total_guests_after: number;
    active_accepted_guests: number;
    pending_guests: number;
    declined_guests: number;
    available_capacity: number;
    required_capacity: number;
    capacity_sufficient: boolean;
    additional_seats_needed: number;
    additional_units_needed: number;
    new_separation_rules_count: number;
  };
  to_update: RsvpGuestUpdateItem[];
  to_add: RsvpGuestAddItem[];
  unchanged: RsvpGuestUnchangedItem[];
  ambiguities: RsvpAmbiguity[];
  errors: GuestRowError[];
  new_separation_rules: PreviewSeparationRule[];
}

export interface RsvpCommitResponse {
  success: boolean;
  plan_id: number;
  plan_name: string;
  status: PlanStatus;
  arrangement_type: ArrangementType;
  updated_count: number;
  added_count: number;
  unchanged_count: number;
  new_separation_rules_count: number;
  total_guests: number;
  active_accepted_guests: number;
  pending_guests: number;
  declined_guests: number;
  capacity_expanded: boolean;
  previous_capacity: number;
  new_capacity: number;
  added_units_count: number;
  added_unit_ids: number[];
  added_unit_numbers: number[];
  uploaded_file_id: number;
  storage_provider: "LOCAL" | "S3";
  storage_key: string;
}

export interface ValidationReport {
  pre_optimize_ready: boolean;
  approval_ready: boolean;
  optimizer_reachable: boolean;
  checks: DiagnosticCheck[];
  summary: {
    total_guests: number;
    accepted_guests?: number;
    pending_guests?: number;
    declined_guests?: number;
    total_capacity: number;
    assigned_guests: number;
    unassigned_guests: number;
    accessible_guests: number;
    accessible_seats: number;
    separation_rules: number;
  };
}

export interface OptimizeResponse {
  status: "OPTIMAL" | "FEASIBLE" | "INFEASIBLE";
  errors?: string[];
  reasons?: string[];
  suggestions?: string[];
  conflicts?: Array<{
    type: string;
    message: string;
    affected_guests?: unknown[];
  }>;
  warnings?: string[];
  assignments?: Array<{
    guest_id: number;
    seat_id: number;
    is_locked?: boolean;
  }>;
  comparison?: AssignmentComparisonRow[];
}
