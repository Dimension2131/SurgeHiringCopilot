'use strict';

const { Roles } = require('./Roles');

// These are the made-up staff I seed for each job role: the Project Lead first, then three Leads, three Seniors,
// three Juniors and one Intern, so the "one level above" rule always has several people to choose from and a
// busy or absent person does not leave a gap. Project Management has no lead here because project.lead in
// DemoAccounts.js already is its Project Lead. I kept every name from the earlier rosters, so a database seeded
// before only gains people and never ends up with a second set of the same ones. A username is firstname.lastname,
// so no first name and last name pair may appear twice (tests/PhaseR1c.test.js checks it).
const Teams = [
  { jobRoleName: 'Software Engineering', projectLead: 'Sajith Ekanayake', leads: ['Ishara Bandara', 'Meera Nadarajah', 'Chaminda Jayasinghe'], seniors: ['Tharushi Fernando', 'Ravi Chandran', 'Nadeesha Peiris'], juniors: ['Kavindi Silva', 'Arjun Kumar', 'Tharindu Wickramasinghe'], interns: ['Nimal Perera'] },
  { jobRoleName: 'Quality Assurance', projectLead: 'Hiruni Senanayake', leads: ['Chamod Herath', 'Roshan Abeysekera', 'Sumudu Karunanayake'], seniors: ['Farhan Nizar', 'Priya Ratnam', 'Rizwan Hussain'], juniors: ['Kiran Selvam', 'Amaya Gunasekara', 'Ayesha Mansoor'], interns: ['Sanduni Wickrama'] },
  { jobRoleName: 'Data and AI', projectLead: 'Lakshan Gamage', leads: ['Anusha Sivakumar', 'Dinesh Rodrigo', 'Janaka Ratnayake'], seniors: ['Fathima Rizna', 'Pasindu Liyanage', 'Shalini Ratnasingam'], juniors: ['Gayani Samarasinghe', 'Vimal Raj', 'Hasitha Amarasinghe'], interns: ['Yasiru Abeywardena'] },
  { jobRoleName: 'DevOps and Infrastructure', projectLead: 'Nuwan Karunaratne', leads: ['Shehan Cooray', 'Lavanya Krishnan', 'Ruchira Gunawardena'], seniors: ['Imran Cassim', 'Dulani Rathnayake', 'Mohamed Fazil'], juniors: ['Malith Weerasinghe', 'Keerthana Mohan', 'Sandali Jayatilleke'], interns: ['Kavinda Hettiarachchi'] },
  { jobRoleName: 'UI/UX Design', projectLead: 'Oshadi Wijesinghe', leads: ['Rukshan Fonseka', 'Thilini Ranasinghe', 'Dilrukshi Edirisinghe'], seniors: ['Aisha Hameed', 'Buddhika Samaraweera', 'Tharaka Dassanayake'], juniors: ['Chathura Mallawa', 'Nivetha Ganesan', 'Ishani Wijekoon'], interns: ['Nethmi Basnayake'] },
  { jobRoleName: 'Project Management', projectLead: null, leads: ['Manjula Dissanayake', 'Yasmin Ismail', 'Gihan Seneviratne'], seniors: ['Asela Ratnayake', 'Vithya Balan', 'Lakmini Weerakoon'], juniors: ['Isuru Madushanka', 'Hasini Alwis', 'Sameera Jayakody'], interns: ['Ruvini Atapattu'] },
  { jobRoleName: 'Business Analysis', projectLead: 'Prabath Jayawardena', leads: ['Sharmila Devi', 'Eranga Pathirana', 'Dhanushka Liyanage'], seniors: ['Nuzha Farook', 'Kasun Wijeratne', 'Ramesh Subramaniam'], juniors: ['Dharshi Yogan', 'Sachini Kulatunga', 'Chamari Dissanayaka'], interns: ['Pubudu Ekanayaka'] },
  { jobRoleName: 'Cybersecurity', projectLead: 'Charith Abeysinghe', leads: ['Nirmala Thevarajah', 'Harsha Vitharana', 'Shiranthi Goonetilleke'], seniors: ['Anwar Sadiq', 'Tilaka Ranaweera', 'Janith Perumal'], juniors: ['Sewwandi Kodikara', 'Mathusha Rajan', 'Dasun Welikala'], interns: ['Pamodi Jayalath'] },
  { jobRoleName: 'Mobile Development', projectLead: 'Udara Jayasekara', leads: ['Kanchana Dharmasena', 'Rohan Thambiah', 'Hansika Ediriweera'], seniors: ['Sajini Mohottala', 'Yohan Fernandopulle', 'Shamila Navaratne'], juniors: ['Tharusha Kulasekara', 'Ahamed Rishan', 'Dilini Obeysekere'], interns: ['Nuwanthi Gamlath'] },
  { jobRoleName: 'Product Management', projectLead: 'Amali Wanigasekara', leads: ['Sanjeewa Welgama', 'Kumari Ariyaratne', 'Pradeep Alahakoon'], seniors: ['Vishmi Hewage', 'Navin Thiyagarajah', 'Sithara Jayamanne'], juniors: ['Ashen Tennakoon', 'Zahra Lebbe', 'Thisaru Pathmasiri'], interns: ['Dulmini Amarakoon'] },
  { jobRoleName: 'Customer Support', projectLead: 'Malika Samarakoon', leads: ['Ranjith Kumarasinghe', 'Fazna Marikkar', 'Gayan Pinto'], seniors: ['Sumaiya Thaha', 'Lahiru Opatha', 'Menaka Rupasinghe'], juniors: ['Randika Jayaweera', 'Ishmath Careem', 'Kaushalya Mudalige'], interns: ['Tharindi Galappatti'] },
  { jobRoleName: 'Technical Writing', projectLead: 'Sanjaya Ranatunga', leads: ['Ayomi Delgoda', 'Faizal Bakeer', 'Chandima Welamedage'], seniors: ['Nelum Kuruppu', 'Reshan Abeygunawardena', 'Sabrina Jifry'], juniors: ['Thanuja Pathirage', 'Yudhika Sandanayake', 'Mihiran Wickremaratne'], interns: ['Samadhi Kariyawasam'] },
];

// I turn one person into an account like the demo ones: the username is firstname.lastname.
function BuildSeedAccount(fullName, role, jobRoleName, seniority) {
  const [firstName, lastName] = fullName.split(' ');
  return { username: (firstName + '.' + lastName).toLowerCase(), firstName, lastName, displayName: fullName, role, jobRoleName, seniority };
}

// I list every account for one job role, most senior first.
function BuildTeamAccounts(team) {
  const BuildEmployees = (names, seniority) => names.map((name) => BuildSeedAccount(name, Roles.EMPLOYEE, team.jobRoleName, seniority));
  return [
    ...(team.projectLead ? [BuildSeedAccount(team.projectLead, Roles.PROJECT_LEADER, team.jobRoleName, 'LEAD')] : []),
    ...BuildEmployees(team.leads, 'LEAD'),
    ...BuildEmployees(team.seniors, 'SENIOR'),
    ...BuildEmployees(team.juniors, 'JUNIOR'),
    ...BuildEmployees(team.interns, 'INTERN'),
  ];
}

const SeedRoster = Object.freeze(Teams.flatMap(BuildTeamAccounts));

module.exports = { SeedRoster };
