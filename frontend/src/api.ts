import type {
  ArrangementType,
  CreatePlanPayload,
  CreatePlanResponse,
  DeletePlanResponse,
  GuestPreviewResponse,
  OptimizeResponse,
  PlanSummary,
  Priority,
  RsvpCommitResponse,
  RsvpPreviewResponse,
  RsvpStatus,
  ValidationReport,
  WorkspaceData,
} from "./types";

const BASE = import.meta.env.VITE_API_URL || "http://localhost:3000";

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE}${path}`, init);

  if (!response.ok) {
    let message = response.statusText;
    try {
      const data = await response.json();
      message = data.message || data.detail || message;
    } catch {
      // Keep HTTP status text when body is not JSON.
    }
    throw new Error(
      typeof message === "string" ? message : JSON.stringify(message)
    );
  }

  if (response.status === 204) return null as T;

  const contentType = response.headers.get("content-type");
  return (
    contentType?.includes("application/json")
      ? response.json()
      : response.text()
  ) as Promise<T>;
}

const jsonInit = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const api = {
  baseUrl: BASE,

  // Plans
  async plans(): Promise<PlanSummary[]> {
    const res = await req<{ plans?: PlanSummary[] } | PlanSummary[]>("/api/plans");
    if (Array.isArray(res)) return res;
    return Array.isArray(res?.plans) ? res.plans : [];
  },

  previewGuests(file: File): Promise<GuestPreviewResponse> {
    const formData = new FormData();
    formData.append("guest_file", file);
    return req<GuestPreviewResponse>("/api/plans/preview-guests", {
      method: "POST",
      body: formData,
    });
  },

  templateUrl(): string {
    return `${BASE}/api/plans/template`;
  },

  createPlan(
    data: CreatePlanPayload,
    file?: File | null
  ): Promise<CreatePlanResponse> {
    const formData = new FormData();
    Object.entries(data).forEach(([key, value]) => {
      if (value !== undefined) {
        formData.append(key, String(value));
      }
    });
    if (file) {
      formData.append("guest_file", file);
    }
    return req<CreatePlanResponse>("/api/plans", {
      method: "POST",
      body: formData,
    });
  },

  deletePlan(id: string | number): Promise<DeletePlanResponse> {
    return req<DeletePlanResponse>(`/api/plans/${id}`, {
      method: "DELETE",
    });
  },

  previewRsvp(
    id: string | number,
    file: File
  ): Promise<RsvpPreviewResponse> {
    const formData = new FormData();
    formData.append("guest_file", file);
    return req<RsvpPreviewResponse>(`/api/plans/${id}/rsvp/preview`, {
      method: "POST",
      body: formData,
    });
  },

  commitRsvp(
    id: string | number,
    file: File
  ): Promise<RsvpCommitResponse> {
    const formData = new FormData();
    formData.append("guest_file", file);
    return req<RsvpCommitResponse>(`/api/plans/${id}/rsvp/commit`, {
      method: "POST",
      body: formData,
    });
  },

  // Workspace
  workspace(id: string | number): Promise<WorkspaceData> {
    return req<WorkspaceData>(`/api/workspace/${id}`);
  },

  // Guests
  addGuest(
    id: string | number,
    body: {
      name: string;
      group_id?: string | null;
      age?: number | null;
      priority?: Priority;
      rsvp_status?: RsvpStatus;
      mobile_number?: string | null;
      accessibility_required?: boolean;
      warm_seat_requirement?: boolean;
    }
  ): Promise<{ guest_id: number; name: string }> {
    return req(`/api/workspace/${id}/guests`, jsonInit("POST", body));
  },

  updateGuest(
    id: string | number,
    guestId: number,
    body: Partial<{
      name: string;
      group_id: string | null;
      age: number | null;
      priority: Priority;
      rsvp_status: RsvpStatus;
      mobile_number: string | null;
      accessibility_required: boolean;
      warm_seat_requirement: boolean;
    }>
  ): Promise<{ guest_id: number; name: string; group_id: string | null }> {
    return req(
      `/api/workspace/${id}/guests/${guestId}`,
      jsonInit("PATCH", body)
    );
  },

  deleteGuest(
    id: string | number,
    guestId: number
  ): Promise<{ success: boolean }> {
    return req(`/api/workspace/${id}/guests/${guestId}`, {
      method: "DELETE",
    });
  },

  importGuestsToPlan(
    id: string | number,
    file: File
  ): Promise<{
    success: boolean;
    imported_count: number;
    imported_separation_rules?: number;
  }> {
    const formData = new FormData();
    formData.append("guest_file", file);
    return req(`/api/workspace/${id}/guests/import`, {
      method: "POST",
      body: formData,
    });
  },

  // Venue configuration
  setZones(
    id: string | number,
    body: { warm_seat_ids: number[]; cold_seat_ids: number[] }
  ): Promise<{ success: boolean; warm_count: number; cold_count: number }> {
    return req(`/api/workspace/${id}/seat-zones`, jsonInit("PUT", body));
  },

  setAccessibility(
    id: string | number,
    body: { accessible_seat_ids: number[] }
  ): Promise<{ success: boolean; accessible_count: number }> {
    return req(
      `/api/workspace/${id}/seat-accessibility`,
      jsonInit("PUT", body)
    );
  },

  updateVenue(
    id: string | number,
    body: {
      arrangement_type: ArrangementType;
      unit_count: number;
      seats_per_unit: number;
      section_count: number;
    }
  ): Promise<{
    success: boolean;
    arrangement_type: ArrangementType;
    unit_count: number;
    seats_per_unit: number;
    total_capacity: number;
    section_count: number;
  }> {
    return req(`/api/workspace/${id}/venue`, jsonInit("PUT", body));
  },

  // Manual review & locking
  manualAssign(
    id: string | number,
    guestId: number,
    seatId: number | null
  ): Promise<{ success: boolean }> {
    return req(
      `/api/workspace/${id}/manual-assignment`,
      jsonInit("POST", { guest_id: guestId, seat_id: seatId })
    );
  },

  swapAssignments(
    id: string | number,
    guestIdA: number,
    guestIdB: number
  ): Promise<{ success: boolean }> {
    return req(
      `/api/workspace/${id}/swap-assignments`,
      jsonInit("POST", { guest_id_a: guestIdA, guest_id_b: guestIdB })
    );
  },

  toggleLock(
    id: string | number,
    guestId: number,
    isLocked: boolean
  ): Promise<{ success: boolean; guest_id: number; is_locked: boolean }> {
    return req(
      `/api/workspace/${id}/assignments/${guestId}/lock`,
      jsonInit("PATCH", { is_locked: isLocked })
    );
  },

  // Optimizer & Approval & Export
  optimizePlan(
    id: string | number,
    timeLimit = 30
  ): Promise<OptimizeResponse> {
    return req(
      `/api/workspace/${id}/optimize`,
      jsonInit("POST", { time_limit: timeLimit })
    );
  },

  approvePlan(id: string | number): Promise<{ success: boolean; status: string }> {
    return req(`/api/workspace/${id}/approve`, jsonInit("POST"));
  },

  validateWorkspace(id: string | number): Promise<ValidationReport> {
    return req<ValidationReport>(`/api/workspace/${id}/validate`, jsonInit("POST"));
  },

  exportUrl(id: string | number, view: "guest" | "table" = "guest"): string {
    return `${BASE}/api/workspace/${id}/export?view=${view}`;
  },

  exportXlsxUrl(id: string | number): string {
    return `${BASE}/api/workspace/${id}/export-xlsx`;
  },
};
