'use strict';

const { CanUseRequestsPage } = require('../config/RequestPermissions');

// I bundle the rules for interview templates: who may see them and what they look like when sent to the
// browser. It is small for now because templates can only be read; editing them comes later.
function CreateInterviewTemplateService(templateStore) {
  // I list the active interview templates with their phases, for the dropdown on the job requisition form.
  // Only the roles that can open the job requisitions page may see them.
  function ListTemplatesFor(user) {
    if (!CanUseRequestsPage(user.role)) {
      return { ok: false, status: 403, error: "You don't have access to do that." };
    }
    return { ok: true, templates: templateStore.ListActiveTemplates() };
  }

  return { ListTemplatesFor };
}

module.exports = { CreateInterviewTemplateService };
