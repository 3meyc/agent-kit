// Loaded by `npm test` before every test file (`node --import`): what a test reads from this
// machine is set here, so a managed machine sees what CI sees. Child processes inherit it.
//
// The machine's own managed settings (an MDM-managed Mac's managed-settings.json) are not read.
process.env.KIT_MANAGED_SETTINGS_DIR = "";
