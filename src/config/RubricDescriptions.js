'use strict';

// I keep the starting text of every rubric score description here. All of it is a first draft that HR can edit.
// Each list runs from score 1 to score 5. The fixed criteria read the same at every level; skill rows are written
// for the depth expected at the vacancy's level.
const FixedCriterionWeight = 2;
const ScoreLevelCount = 5;
const DescriptionMaxCharacters = 300;

// Where a row's descriptions came from. KEPT marks rows saved before I tracked this: HR may have changed them.
const DescriptionOrigins = Object.freeze({ STATIC: 'STATIC', AI_DRAFT: 'AI_DRAFT', HR_EDITED: 'HR_EDITED', KEPT: 'KEPT' });
// The AI only replaces these rows when HR confirms.
const ProtectedOrigins = Object.freeze([DescriptionOrigins.HR_EDITED, DescriptionOrigins.KEPT]);
// Where a row is in the drafting queue.
const DraftStatuses = Object.freeze({ NONE: 'NONE', QUEUED: 'QUEUED', RUNNING: 'RUNNING', FAILED: 'FAILED' });

const CriterionDescriptions = Object.freeze({
  'Communication': Object.freeze([
    'Struggles to communicate ideas or listen to others.',
    'Communicates with support but important details may be unclear.',
    'Shares information clearly in familiar situations and listens to others.',
    'Communicates clearly and adapts messages to different people.',
    'Communicates with exceptional clarity, empathy and active listening.',
  ]),
  'Problem solving': Object.freeze([
    'Cannot yet identify a workable next step, even with guidance.',
    'Identifies simple next steps with close guidance.',
    'Works through familiar problems using a sensible approach.',
    'Breaks down unfamiliar problems and evaluates possible solutions.',
    'Approaches complex problems thoughtfully and helps others find effective solutions.',
  ]),
  'Teamwork': Object.freeze([
    'Has difficulty contributing respectfully to shared work.',
    'Contributes with regular guidance and reminders.',
    'Works cooperatively and completes their part of shared tasks.',
    'Actively supports teammates and handles differing views constructively.',
    'Builds trust, includes others and helps the team work effectively.',
  ]),
  'Professionalism': Object.freeze([
    'Needs substantial support to act reliably and respectfully.',
    'Shows developing reliability and responds to guidance.',
    'Acts respectfully, follows agreed expectations and takes responsibility.',
    'Consistently demonstrates reliability, integrity and accountability.',
    'Sets an excellent example through integrity, ownership and respect.',
  ]),
  'Technical design': Object.freeze([
    'Cannot yet outline a design that meets the stated need.',
    'Outlines a simple design only with close guidance.',
    'Produces a sound design for a familiar problem and explains the main choices.',
    'Designs clear, maintainable solutions and anticipates likely problems.',
    'Designs well for complex needs and helps others improve their designs.',
  ]),
  'Architecture': Object.freeze([
    'Cannot yet describe how the parts of a system fit together.',
    'Describes parts of a system but misses important dependencies.',
    'Explains a workable structure and how its main parts interact.',
    'Makes well-reasoned structural choices that allow for scale, security and change.',
    'Sets a clear long-term direction for complex systems and explains its limits honestly.',
  ]),
  'Ownership': Object.freeze([
    'Leaves problems for others and does not follow up.',
    'Completes assigned work but needs prompting to follow it through.',
    'Takes responsibility for their work and reports problems in good time.',
    'Follows problems through to a result, including outside their immediate task.',
    'Takes responsibility for wider outcomes and helps others do the same.',
  ]),
  'Decision-making': Object.freeze([
    'Cannot yet explain how they would choose between options.',
    'Decides only with close guidance and gives limited reasons.',
    'Makes reasonable decisions on familiar matters and explains why.',
    'Weighs evidence and consequences well, including when information is incomplete.',
    'Makes sound decisions under pressure, explains them clearly and revisits them when facts change.',
  ]),
  'Coaching': Object.freeze([
    'Shows no clear approach to helping others develop.',
    'Shares answers but rarely helps others learn.',
    'Gives useful, respectful feedback when asked.',
    'Adapts guidance to the person and helps them solve problems themselves.',
    'Builds lasting capability in others and creates a habit of learning in the team.',
  ]),
  'Conflict handling': Object.freeze([
    'Avoids disagreement or makes it worse.',
    'Notices conflict but needs help to respond constructively.',
    'Addresses ordinary disagreements calmly and listens to each side.',
    'Resolves difficult disagreements fairly and keeps working relationships intact.',
    'Handles serious conflict with skill and helps prevent it from recurring.',
  ]),
  'Delegation': Object.freeze([
    'Shows no clear approach to sharing work.',
    'Hands out tasks with little context or follow-up.',
    'Assigns work with clear expectations and checks progress.',
    'Matches work to people, gives them room and supports them when needed.',
    'Uses delegation to grow the team while keeping accountability clear.',
  ]),
  'Stakeholder management': Object.freeze([
    'Does not identify who is affected by the work.',
    'Keeps some people informed but misses important concerns.',
    'Identifies the main stakeholders and keeps them informed.',
    'Manages differing expectations and raises difficult news early.',
    'Builds strong trust and agreement among stakeholders with competing interests.',
  ]),
  'Vision': Object.freeze([
    'Cannot yet describe a direction for the team or product.',
    'Describes short-term tasks with little sense of direction.',
    'Explains a sensible direction and how current work supports it.',
    'Sets clear priorities for the future and helps others understand them.',
    'Shapes a convincing long-term direction that others commit to.',
  ]),
  'Business alignment': Object.freeze([
    'Does not connect the work to any business need.',
    'Recognises business needs only when they are pointed out.',
    'Connects team work to stated business goals.',
    'Uses business goals to guide priorities and explains the trade-offs.',
    'Anticipates business needs and shapes plans that deliver clear value.',
  ]),
  'Planning and delivery': Object.freeze([
    'Cannot yet break work into a workable plan.',
    'Plans simple tasks with close guidance.',
    'Makes realistic plans for familiar work and tracks progress.',
    'Plans complex work, manages dependencies and adjusts early.',
    'Delivers large, uncertain work reliably and helps others plan well.',
  ]),
  'Risk management': Object.freeze([
    'Does not identify obvious risks.',
    'Identifies some risks but has no clear response.',
    'Identifies the main risks and proposes sensible responses.',
    'Ranks risks, assigns owners and monitors them actively.',
    'Anticipates complex risks and builds plans that stay workable when they occur.',
  ]),
  'Prioritisation': Object.freeze([
    'Treats all work as equally urgent.',
    'Orders work only with close guidance.',
    'Orders work sensibly using urgency and importance.',
    'Balances value, effort and deadlines and explains what will wait.',
    'Keeps a team focused on the most valuable work as conditions change.',
  ]),
  'Trade-offs': Object.freeze([
    'Does not recognise that choices have costs.',
    'Notices costs only when prompted.',
    'Compares the main costs and benefits of the options.',
    'Makes balanced choices and states what is given up.',
    'Handles competing demands with sound judgement and wins agreement on the cost.',
  ]),
});

// "%s" is replaced with the skill name. The Intern text does not assume any previous employment.
const SkillDescriptionPatterns = Object.freeze({
  INTERN: Object.freeze([
    'No clear evidence of %s yet, even with a simple prompt.',
    'Shows an initial understanding of %s with close guidance.',
    'Shows a developing foundation in %s through learning, study or practical examples.',
    'Applies %s well in relevant tasks and learns from feedback.',
    'Shows strong potential in %s and can explain or demonstrate thoughtful application.',
  ]),
  JUNIOR: Object.freeze([
    'No clear evidence of %s from work, study or projects.',
    'Knows the basics of %s but needs frequent guidance to apply them.',
    'Applies %s to routine tasks with occasional guidance.',
    'Applies %s independently to routine tasks and checks their own work.',
    'Applies %s confidently to unfamiliar tasks and can explain the choices made.',
  ]),
  SENIOR: Object.freeze([
    'No clear evidence of practical experience with %s.',
    'Uses %s for routine work only and needs help with harder problems.',
    'Applies %s independently to complex work and explains the main trade-offs.',
    'Shows deep command of %s, solves difficult problems and guides others.',
    'Sets the standard for %s in demanding situations and improves how others use it.',
  ]),
  LEAD: Object.freeze([
    'No clear evidence of the depth in %s needed to guide a team.',
    'Has personal experience with %s but little evidence of guiding others in it.',
    'Guides a team\'s use of %s and makes sound technical choices.',
    'Sets direction for %s across complex work and develops others in it.',
    'Shapes long-term practice in %s beyond one team and judges its limits well.',
  ]),
});

// I create the five descriptions for one skill at one level.
function CreateSkillDescriptions(name, seniority) {
  return SkillDescriptionPatterns[seniority].map((pattern) => pattern.replace('%s', () => name.toLowerCase()));
}

module.exports = { FixedCriterionWeight, ScoreLevelCount, DescriptionMaxCharacters, DescriptionOrigins, ProtectedOrigins, DraftStatuses, CriterionDescriptions, CreateSkillDescriptions };
