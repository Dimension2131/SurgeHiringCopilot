'use strict';

const { CanUseRequestsPage } = require('../config/RequestPermissions');

function CreateInterviewTemplateService(templateStore) {
  function ListTemplatesFor(user) {
    if (!CanUseRequestsPage(user.role)) {
      return { ok: false, status: 403, error: "You don't have access to do that." };
    }
    return { ok: true, templates: templateStore.ListActiveTemplates() };
  }

  return { ListTemplatesFor };
}

module.exports = { CreateInterviewTemplateService };
