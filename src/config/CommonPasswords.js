'use strict';

// I keep the 1,000 most used passwords that would otherwise pass my rules (8 or more characters, a letter and a
// number). Shorter or letters-only ones are refused anyway, so listing them would add nothing.
// Source: SecLists by Daniel Miessler (MIT licence), Passwords/Common-Credentials/100k-most-used-passwords-NCSC.txt,
// most used first, lowercased, ASCII without spaces, duplicates removed.
// I use String.raw so a backslash in a password stays a backslash.
const CommonPasswords = new Set(String.raw`
password1 1q2w3e4r5t 1qaz2wsx myspace1 1q2w3e4r qwerty123 target123 1g2w3e4r zag12wsx gwerty123 1234qwer
iloveyou1 fuckyou1 princess1 passer2009 abcd1234 football1 jordan23 12qwaszx 123456789a fqrg7cs493 michael1
babygirl1 blink182 qwer1234 j38ifubn q1w2e3r4 iloveyou2 jessica1 fuckyou2 anthony1 q1w2e3r4t5y6 baseball1
passw0rd trustno1 qwerty12 charlie1 asdf1234 asshole1 superman1 fuk19600 29rsavoy sunshine1 1qazxsw2
password12 password2 hello123 3rjs1la7qe brandon1 12345qwert q1w2e3r4t5 a123456789 dpbk1234 pe#5gz29ptzmse
matthew1 computer1 michelle1 william1 welcome1 zaq12wsx jasmine1 liverpool1 1qaz2wsx3edc chicken1 butterfly1
qwerty12345 pokemon1 123qweasd chelsea1 chocolate1 1234567a 111222tianya america1 jennifer1 freedom1 1password
a838hfid 1234abcd myspace123 madison1 samantha1 elizabeth1 mustang1 diamond1 whatever1 n0=acc3ss super123
password123 spongebob1 1q2w3e4r5t6y a1b2c3d4 friends1 123hfjdk147 123456789q heather1 sojdlg123aljg iw14fi9j
yankees1 bubbles1 fuckoff1 cowboys1 patrick1 melissa1 alexander1 raiders1 zxcvbnm1 a1234567 qqww1122 jackson1
asdfghjkl1 qazwsx123 newyork1 richard1 destiny1 slipknot1 monster1 blessed1 spiderman1 beautiful1 421uiopy258
aa123456 scooter1 myspace2 1a2b3c4d 12345678a 1v7upjw3nt babyboy1 brittany1 123456abc forever1 metallica1
cameron1 christian1 danielle1 samsung1 gangsta1 letmein1 qwerty123456 qwert123 uqa9ebw445 iloveyou12 arsenal1
qwerty1234 yagjecc826 dolphin1 loveyou1 tiffany1 playboy1 starwars1 123qwe123 sz9kqcctwy crystal1 abc123456
password3 poohbear1 jackass1 jonathan1 nicholas1 angel123 iloveme1 rainbow1 shannon1 123qweasdzxc victoria1
pa55word popcorn1 p3rat54797 steelers1 lakers24 rockstar1 florida1 peaches1 love4ever abcdefg1 thunder1
vanessa1 happy123 iverson3 satan666 babygurl1 qwert12345 chester1 yourmom1 love1234 midnight1 charles1
rush2112 greenday1 precious1 brooklyn1 stephanie1 lebron23 polniypizdec0211 a12345678 money123 3d8cubaj2e
abc12345 career121 12345qwerty qq123456 soccer12 zxcvbnm123 password11 qw123321 southside1 soccer10 rebecca1
getmoney1 brianna1 ig4abox4 ronaldo7 bigdaddy1 courtney1 123456aa chicago1 jesus123 monkey123 hollister1
w5txn36alfw password7 awesome1 gabriel1 gateway1 yuantuo2012 princess12 bitch123 element1 fishing1 natalie1
apple123 babygirl12 zachary1 antonio1 monkey12 bitches1 grandma1 scarface1 chris123 abcdefg123 softball1
twilight1 pumpkin1 loveyou2 ladybug1 benjamin1 fuckyou123 cookies1 hallo123 pass1234 password5 soccer11
password01 inuyasha1 sabrina1 n8zgt5p0shw= rangers1 123456qwerty nirvana1 superstar1 groupd2013 airforce1
3odi15ngxb internet1 westside1 christina1 flowers1 icecream1 bulldog1 redneck1 johncena1 asdasd123 cupcake1
frankie1 p@ssw0rd qti7zxh18u football12 snickers1 september1 123456789m 123456789z jackson5 kimberly1
runescape1 spencer1 phoenix1 jesus777 1qaz1qaz killer123 a1s2d3f4 g9l2d1fzpy babygirl2 welcome123 zaq1xsw2
megaparol12345 admin123 savannah1 sweetie1 diwtgm8492 1234567q maxwell1 india123 gangster1 hotmail1 myspace12
snowball1 patches1 d1lakiss trouble1 green123 mercedes1 james123 winston1 princess2 hollywood1 trinity1
ihateyou1 soccer13 onelove1 success1 forever21 timothy1 1234asdf cocacola1 soccer123 georgia1 stephen1
maryjane1 digital1 sexybitch1 sureno13 paintball1 test1234 summer08 football2 orlando1 password4 shithead1
vrbgqns997 nothing1 comeon11 zxcv1234 bullshit1 monique1 1qa2ws3ed cutiepie1 sebastian1 gordon24 sexygirl1
qwerty321 porsche1 password13 david123 teddybear1 baseball12 qazwsx12 fuckyou69 elephant1 houston1 allison1
smoke420 buddy123 iloveme2 skittles1 x4ivyga51f chopper1 drummer1 music123 vincent1 qwe12345 iloveyou3
christine1 pa55w0rd pokemon123 raymond1 bradley1 packers1 isabella1 123456789s charmed1 panther1 charlotte1
barcelona1 hardcore1 1loveyou tnk0mk16vx qweasd123 carolina1 asdqwe123 2012comeer naruto123 fordf150 asd123456
ilovehim1 yfdbufnjh10305070 johnson1 password10 baseball2 password0 lilwayne1 melanie1 thebest1 natasha1
ferrari1 fuku00198 pebbles1 abigail1 spartan117 qwerty11 tiger123 genesis1 alabama1 evony192 budlight1
ka_djkhjsy6 alejandro1 newport1 montana1 fuckme69 devil666 dragon123 mexican1 12qw23we 1234567890q sample123
penguin1 remember1 aaliyah1 blondie1 wrestling1 asdfasdf1 kenneth1 veronica1 summer09 passer2011 cricket1
123qwerty myspace3 sk84life dumbass1 vampire1 darkness1 daniel123 azerty123 youbye123 dragons1 formula1
password9 wangyut2 cheyenne1 monkeys1 alexandra1 dolphins1 pitbull1 miranda1 teacher1 jeffrey1 england1
1myspace dragon12 killer12 agent007 123456789j idontknow1 jamaica1 lucky123 loverboy1 panthers1 lollipop1
1princess death666 iloveyou7 special1 dodgers1 blahblah1 justice1 shadow12 babydoll1 123456qwe bulldogs1
dalejr88 abcde12345 password00 6hbf28w791 broncos1 sweetpea1 kitty123 buttercup1 lilmama1 123456asd loser123
dominic1 password8 lindsey1 summer07 candy123 password69 password22 sexymama1 lovebug1 newlife1 dickhead1
123456789k master123 atlanta1 mommy123 scorpio1 yousuck1 barbara1 pakistan1 lover123 yankees2 sk8ordie
molly123 creative1 redskins1 kristen1 bella123 liberty1 christmas1 october1 schalke04 sammy123 5hsu75kpot
soccer14 akopa123 pantera1 shadow123 drpepper1 a1b2c3d4e5 patricia1 warcraft1 123456789d naruto12 sunflower1
michael2 warrior1 november1 passion1 marines1 1234567890a porsche911 gregory1 michigan1 cookie123 vikings1
ocpoook325 marissa1 my2girls zxasqw12 qazwsxedc1 123456789l fuckyou12 yahoo123 chargers1 aaron431 brother1
stanley1 country1 swordfish1 december1 boobies1 catherine1 kittycat1 patriots1 hershey1 monkey11 perfect1
123456789p scoobydoo1 skyline1 douglas1 butterfly2 bigdick1 micheal1 baseball7 wow12345 caroline1 pickles1
qwe123qwe kevin123 thuglife1 smile123 williams1 football10 google123 1q2w3e4r5 password23 tristan1 germany1
maverick1 bettyboop1 juggalo1 jordan12 snowman1 lindsay1 ncc1701d football7 alladin79 therock1 myspace7
just4fun spiderman3 apollo13 katherine1 fucklove1 baseball3 1asshole ronaldo9 serenity1 brownie1 everton1
warcraft3 ireland1 bubblegum1 hotstuff1 claudia1 12345qwe asdfg123 cashmoney1 1q2w3e4r5t6y7u8i9o0p longhorns1
123456789o aobo2010 nicole12 marlboro1 loveme123 marshall1 superman12 garfield1 something1 polniypizdec110211
12345abc september2 cheater1 cracker1 5xfgs3ii9d arizona1 superman2 y6p67ftrqj monkey13 password6 rosebud1
rocky123 scrappy1 jordan123 thumper1 slayer666 black123 linkedin1 baseball11 skate4life 1babygirl butthead1
cynthia1 maximus1 whitney1 as123456 purple12 colombia1 soccer15 maria123 baseball10 1a2s3d4f shopping1
nks230kjs82 123456as dreamer1 tyler123 fashion1 ricardo1 babygirl13 ashley12 princess10 preston1 alejandra1
wildcats1 champion1 cutie123 pokemon12 nichole1 ashley123 boricua1 love12345 january1 russell1 lovelove1
daniel12 classof09 simpsons1 eastside1 monkey22 12345678q windows1 bananas1 987654321a hottie101 kaitlyn1
derrick1 baseball5 daddy123 anthony2 nicole123 jason123 pizza123 truelove1 beatles1 power123 metal666
qwe123456 football11 corvette1 garrett1 123456qw private1 babycakes1 1fr2rfq7xl puppies1 aaaa1111 soccer22
maprchem56458 baller23 michael123 nintendo1 valerie1 sublime1 eleven11 asshole2 logitech1 iloveyou13
pineapple1 iloveyou22 qweasdzxc123 fireman1 hannah123 caitlin1 peter123 australia1 angelica1 justin123
fuckyou3 anderson1 phantom1 breanna1 myspace11 jumpman23 asdf3423 drowssap1 sunshine2 purple123 lasvegas1
5532361cnjqrf 123456789b fernando1 sarah123 sooners1 iloveyou14 college1 password21 detroit1 secret666
football9 angelina1 bethany1 disturbed1 francis1 f00tball 1a2b3c4d5e carebear1 spiderman2 mitchell1 katrina1
iloveyou4 sexyboy1 cookie12 soccer17 hawaii50 cassidy1 jellybean1 football3 123456ab iloveyou11 princess13
unicorn1 hunting1 blue1234 buttons1 princess11 america10 london12 daisy123 1million kissmyass1 austin316
q123456789 master12 pk3x7w9w holiday1 mexico13 charlie2 phillip1 adriana1 britney1 crazy123 passwort1 hamster1
football5 d71lwz9zjs virginia1 thegame1 flower123 cuddles1 letmein2 justin12 cheese123 iloveyou5 iloveyou123
jeremiah1 r2d2c3po qazwsxedc123 franklin1 uvgx8f8232 a1a2a3a4 jessica123 makayla1 babygirl10 wordpass1
babyblue1 naughty1 billabong1 hottie12 kennedy1 hannah12 goldfish1 baseball13 james007 scruffy1 skate123
princess3 maurice1 chrissy1 nokia6300 princess7 hottie123 kingkong1 theking1 nicolas1 love123456 kristin1
1andonly rebelde1 blackie1 captain1 newcastle1 babyboo1 falcons1 summer06 pussy123 hunter12 indiana1 soccer21
myspace13 southpark1 jessica2 yamahar1 colorado1 jackass2 littleman1 ironman1 american1 trumpet1 victory1
3rjs1la2qe mnbvcxz1 daniela1 summer12 charlie123 ihateyou2 eclipse1 friday13 12345678s skipper1 qwertyu1
marie123 ab123456 friends2 princess01 password1234 natalia1 123456789c babylon5 sexylady1 redhead1 d9zufqd92n
dallas214 myspace5 qweqwe123 qwertyuio1 batista1 andrew12 shadow13 dirtbike1 classof08 123456789r football21
123456789t 1zn6fpn01x 123456qq skeeter1 madonna1 soccer23 lucas123 123mudar sampson1 lincoln1 pass1word
dominique1 batman123 babygirl3 nascar24 allstar1 alex1234 andrew123 cassandra1 trucker1 rooster1 akax89wn
oscar123 gerrard8 hotgirl1 hello1234 asdfgh123 3rjs5la8qe g13916055158 sweetness1 cellphone1 ssyu1314
lovehurts1 miami305 3children monkey69 soccer16 football22 swimming1 alberto1 chicken2 ji394su3 kristina1
p4ssw0rd michael12 chocolate2 michele1 my3girls qarglr123 12qw34er ronaldo1 scotland1 loveme12 lacrosse1
peace123 sunshine12 catfish1 iloveu123 roberto1 6v21wbgad layouts1 fuckyou7 verizon1 nightmare1 pothead1
danny123 sasha123 krystal1 qwertyuiop1 elizabeth2 12345abcde toshiba1 motorola1 tacobell1 sk8board carlos123
emily123 bobby123 hunter123 desiree1 tigger12 fuckthis1 eduardo1 xiang123456 myspace01 theresa1 platinum1
babylove1 rolltide1 polniypizdec1102 diamonds1 project1 nascar88 spongebob2 thomas123 player69
`.trim().split(/\s+/));

module.exports = { CommonPasswords };
