import { create } from 'zustand';

/**
 * Global open/close state for the "Your activity" bottom sheet. The static
 * activity card no longer sits on top of the home page; the sheet is opened
 * from the account menu instead, so the state must be reachable from there
 * while the sheet itself renders once, above the whole app shell.
 */
interface ActivitySheetState {
  open: boolean;
  setOpen: (open: boolean) => void;
}

export const useActivitySheetStore = create<ActivitySheetState>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));
