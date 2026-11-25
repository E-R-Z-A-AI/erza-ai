// A piece of extracted text and where it sits. Passages never span groups (a sheet, a slide, a section).
export interface Unit { text: string; location: string; group: string }
