'use strict';

function CreateManagerCoverService({ requestStore }) {
  function ListUnavailableHiringManagers() {
    const vacancies = requestStore.ListOpenWithUnavailableManager().map((row) => ({
      vacancyId: row.vacancyId,
      jobTitle: row.jobTitle,
      managerName: row.managerName,
      replacements: requestStore.ListReplacementManagers(row.requestedBy, row.jobRoleId),
    }));
    return { ok: true, status: 200, vacancies };
  }

  function ReassignHiringManager(vacancyId, managerId, actorId) {
    const vacancy = ListUnavailableHiringManagers().vacancies.find((entry) => entry.vacancyId === vacancyId);
    if (!vacancy) return { ok: false, status: 409, error: 'This vacancy does not need a new hiring manager.' };
    const manager = vacancy.replacements.find((person) => person.id === managerId);
    if (!manager) return { ok: false, status: 400, error: 'Choose a person from the list.' };
    requestStore.ReplaceHiringManager(vacancyId, managerId, actorId, vacancy.managerName + ' was replaced by ' + manager.displayName);
    return { ok: true, status: 200 };
  }

  return { ListUnavailableHiringManagers, ReassignHiringManager };
}

module.exports = { CreateManagerCoverService };
