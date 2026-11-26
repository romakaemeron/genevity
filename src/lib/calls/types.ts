export type CallDirection = "in" | "out";
export type CallStatus = "new" | "queued" | "transcribing" | "analyzing" | "done" | "skipped" | "failed";
export type AttributionMethod = "manual" | "line" | "greeting" | "schedule" | "unknown";
export type OperatorRole = "admin" | "nurse" | "other";
export type CallType =
  | "in_booking" | "in_price" | "in_consultation" | "in_reschedule" | "in_results" | "in_complaint" | "in_other"
  | "out_callback" | "out_sales" | "out_reminder" | "out_other" | "wrong_number";
export type CallOutcome = "booked" | "not_booked" | "resolved" | "callback_agreed" | "na";
export interface BinotelCall { generalCallId: string; line: string; direction: CallDirection; disposition: string;
  startedAt: Date; billsec: number; waitsec: number; externalNumber: string; isNewCaller: boolean; whoHungUp: string | null }
export interface Segment { start: number; end: number; speaker: string; text: string }   // seconds
export interface Operator { id: string; name: string; aliases: string[]; role: OperatorRole; active: boolean }
export interface Shift { operatorId: string; weekday: number /*1=Mon..7=Sun*/; start: string /*"09:00"*/; end: string }
export interface ShiftOverride { operatorId: string; date: string /*YYYY-MM-DD Kyiv*/; start: string | null; end: string | null /*null = off*/ }
export interface LineAssignment { line: string; operatorId: string; fromDate: string; toDate: string | null }
