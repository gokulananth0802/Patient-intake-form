/**
 * Patient Intake AutoFill — Field Selector Configuration
 *
 * Update the CSS selector arrays below to match your hospital EHR web app.
 * Each key maps to an ordered list of fallback CSS selectors tried from first
 * to last until a visible matching element is found.
 *
 * No changes to content.js or background.js are required when adapting this
 * file to a new hospital application.
 */
export const FIELD_SELECTORS = {
  name: [
    "#patient-name",
    "input[name='patientName']",
    "input[name='patient_name']",
    "input[autocomplete='name']"
  ],
  dateOfBirth: [
    "#patient-dob",
    "input[name='dateOfBirth']",
    "input[name='dob']",
    "input[autocomplete='bday']"
  ],
  allergies: [
    "#patient-allergies",
    "textarea[name='allergies']",
    "input[name='allergies']",
    "select[name='allergies']"
  ],
  currentMedications: [
    "#patient-medications",
    "textarea[name='currentMedications']",
    "textarea[name='medications']",
    "input[name='medications']"
  ],
  reasonForVisit: [
    "#patient-reason",
    "textarea[name='reasonForVisit']",
    "textarea[name='reason']",
    "input[name='reasonForVisit']"
  ]
};
