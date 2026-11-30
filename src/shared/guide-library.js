/**
 * The club's Guide library for the 2027 Moorhead, MN Qualifier: the starter rows the members' Guide shows when the
 * ScriptLibrary or Resources tab has no active rows (src/shared/content.js). Text is copied exactly from the club's
 * Google Docs and PDFs ("2027 Moorhead _ Text & Phone Invitation Scripts", "In-Person Visit Scripts", the three
 * "Judge Invite Email" templates, "Praying for Recruitment Efforts", "Social Media Posts - NCFCA Policy & Ideas",
 * and "Judge Invitation Videos"), with only these changes, approved by the Owner:
 * - the sample post's [Location] [Dates] and [link] are filled in for Moorhead;
 * - http://ncfca.org/judge links use https; Facebook and Instagram links show as words only (not allowed hosts).
 * No personal contact details. To change a script, add rows to the sheet instead of editing this file.
 */
var GuideLibrary = (function () {
  'use strict';

  function row(id, kind, title, subject, html) {
    return { id: id, kind: kind, title: title, subject: subject, html: html, version: '1', active: 'TRUE' };
  }

  var scripts = [
    row("sl-text-invite", "text", "Text Message Template", "",
      "<p>Hello! Our family is participating in a speech and debate competition in Moorhead at Salem Church from " +
      "January 28 - 30, 2027. We need community volunteers to serve as judges. I think you would be an excellent " +
      "person to provide feedback to the students. It takes about 3 hours for 1 round of speech or debate, and we " +
      "have many time slots available. Would you consider judging a round of speech or debate for this " +
      "event?</p><p><a href=\"https://ncfca.org/tournaments/moorhead-mn-qualifier/\">Moorhead Qualifier</a>\t<a " +
      "href=\"https://ncfca.org/judge\">NCFCA.org/judge</a></p>"),
    row("sl-text-follow-up", "text", "Follow-Up Text Message", "",
      "<p>Thank you for speaking with me earlier about our upcoming speech and debate competition in Moorhead at " +
      "Salem Church from January 28 - 30, 2027.  I wanted to follow up to make sure you had the information about the " +
      "tournament.  We really appreciate your considering joining us and serving as a community judge.  The link to " +
      "sign up is below.</p><p><a href=\"https://ncfca.org/tournaments/moorhead-mn-qualifier/\">Moorhead " +
      "Qualifier</a>\t<a href=\"https://ncfca.org/judge\">NCFCA.org/judge</a></p>"),
    row("sl-phone-prior", "text", "Phone: Prior Judge that you know", "",
      "<p>Hi, this is _________________. I’m calling to talk to you about an upcoming tournament for NCFCA Christian " +
      "Speech &amp; Debate. I know you’ve judged for us in the past and we value and appreciate the time you’ve given " +
      "to our league. We have another tournament coming up in Moorhead at Salem Church from January 28 - 30, " +
      "2027.</p><p>As you know, we rely heavily on community volunteers to give feedback to the " +
      "competitors.</p><p>Would you consider joining us again?</p><p>Possible Responses and Suggested " +
      "Answers:</p><ul><li>I’m not sure about my schedule.<ul><li>Polite Answer: I understand. Would it be okay for " +
      "me to text or email you a link with the dates and a bit more information so you can decide?  <a " +
      "href=\"https://ncfca.org/tournaments/moorhead-mn-qualifier/\">Moorhead Qualifier</a> <a " +
      "href=\"https://ncfca.org/judge\">NCFCA.org/judge</a></li></ul></li><li>I don’t think so. (i.e., " +
      "No.)<ul><li>Polite Answer: I understand. Thank you for taking the time to talk with me, and if you know of " +
      "anyone else you think might be interested, please let me know.</li></ul></li><li>Sure! I’d love " +
      "to!<ul><li>Polite Answer: That’s wonderful! Thank you! Would you like me to text or email the link to you?  <a " +
      "href=\"https://ncfca.org/tournaments/moorhead-mn-qualifier/\">Moorhead Qualifier</a>\t<a " +
      "href=\"https://ncfca.org/judge\">NCFCA.org/judge</a></li></ul></li></ul>"),
    row("sl-phone-new", "text", "Phone: New Judge that’s a Friend or Acquaintance", "",
      "<p>Hi, this is _________________. I’m calling to talk to you about an upcoming tournament for a national " +
      "speech and debate organization that I participate in. It’s called NCFCA Christian Speech &amp; Debate and " +
      "we’ll be having a tournament in Moorhead at Salem Church from January 28 - 30, 2027.</p><p>We rely heavily on " +
      "community volunteers to donate time to serve as judges and give feedback to the competitors. I thought you " +
      "would be an excellent person to have as a judge. The time commitment is about three hours for one round of " +
      "speech or debate, and we have many time slots available.</p><p>Would you consider judging a round of speech or " +
      "debate for this event?</p><p>Possible Responses and Suggested Answers:</p><ul><li>I don’t know anything about " +
      "how to judge speech or debate.<ul><li>Polite answer: That’s actually perfect, because our league values " +
      "real-world feedback from a variety of people who will have different perspectives on what they hear and see. " +
      "It’s not about a formula for winning; it’s about students learning real-world communication skills.</li><li>We " +
      "have excellent training videos and value feedback from people from all backgrounds. <a " +
      "href=\"https://ncfca.org/judge\">NCFCA.org/judge</a>      <a " +
      "href=\"https://ncfca.org/tournaments/moorhead-mn-qualifier/\">Moorhead Qualifier</a></li></ul></li><li>I’m not " +
      "sure about my schedule.<ul><li>Polite Answer: I understand. Would it be okay for me to text or email you a " +
      "link with the dates and a bit more information so you can decide? <a " +
      "href=\"https://ncfca.org/tournaments/moorhead-mn-qualifier/\">Moorhead Qualifier</a></li></ul></li><li>I don’t " +
      "think so. (i.e., No.)<ul><li>Polite Answer: I understand. Thank you for taking the time to talk with me, and " +
      "if you know of anyone else you think might be interested, please let me know.</li></ul></li><li>Sure! I’d love " +
      "to!<ul><li>Polite Answer: That’s wonderful! Thank you! All you have to do is register and choose when and what " +
      "you would like to judge. Would you like me to text or email the link to you? <a " +
      "href=\"https://ncfca.org/judge\">NCFCA.org/judge</a>      <a " +
      "href=\"https://ncfca.org/tournaments/moorhead-mn-qualifier/\">Moorhead Qualifier</a></li></ul></li></ul>"),
    row("sl-phone-follow-group", "text", "Phone: Follow-Up to email (or 2nd call): Churches, Businesses & Other Groups", "",
      "<p>Hello, this is _______________________ and I’m a competitor/parent in the NCFCA Christian speech and debate " +
      "league.</p><p>We’re inviting members of the local community to serve as judges at our upcoming tournament in " +
      "Moorhead at Salem Church from January 28 - 30, 2027.</p><p>Recently, ___________________(I/my parent/my " +
      "brother, etc.) sent you an email with information about this event. I’m calling to see if you’ve had a chance " +
      "to look at it and whether you’d be willing to share the opportunity with your ______________________ (church / " +
      "business / law firm).</p><p>(YES) That’s wonderful—thank you so much for helping! Do you have any " +
      "questions?<br>(Unsure/Not Received) No problem! May I send it to you again? What’s the best email address to " +
      "use?<br>(NO) I completely understand. Thank you for your time, and have a great day!</p>"),
    row("sl-phone-follow-person", "text", "Phone: Follow-Up to email (or 2nd call): Individuals", "",
      "<p>Hello, this is _______________________ and I’m a competitor/parent in the NCFCA Christian speech and debate " +
      "league.</p><p>We’re inviting members of the local community to serve as judges at our upcoming tournament in " +
      "Moorhead at Salem Church from January 28 - 30, 2027.</p><p>Recently, ___________________ (I / my parent / my " +
      "sibling, etc.) sent you an email with more information about the tournament, and I’m calling to see if you’ve " +
      "received it and would be interested in judging.</p><p>(YES) That’s wonderful—thank you so much for helping! Do " +
      "you have any questions?<br>(Unsure/Not Received) No problem! May I send it to you again? What’s the best email " +
      "address to use?<br>(NO) I completely understand. Thank you for your time, and have a great day!</p>"),
    row("sl-visit-individual", "visit", "In-Person Visit: Individual", "",
      "<p><i>Churches, Businesses &amp; Community Groups</i></p><h4>🎤 Greet &amp; Introduce</h4><p>👋 Smile and make " +
      "eye contact<br>Hi! My name is __________, and these are __________ and __________.<br>-I’m a competitor in the " +
      "NCFCA Christian Speech &amp; Debate League—a national organization that helps students learn to communicate " +
      "truth with integrity and grace.</p><p>-We’re hosting a tournament at <b>Salem Church on January 28 - 30, " +
      "2027</b>, and we’re inviting people from the community to serve as volunteer judges.</p><h4>🗂️ Share Purpose " +
      "&amp; Flyer</h4><p>(Hold out flyer while speaking)<br>-I wanted to stop by and share this flyer with " +
      "you.<br>-It explains what the tournament is and how people can volunteer to judge.</p><p>-Would your " +
      "[church/business/organization] be willing to help share this opportunity—maybe in a bulletin, email, or by " +
      "posting this flyer?</p><h4>💬 Respond &amp; Offer Next Step</h4><p>✅ If yes:<br>That’s wonderful—thank you so " +
      "much! Judges don’t need any experience, and training is provided.</p><p>❓ If unsure / want info:<br>-No " +
      "problem! The website on the flyer—NCFCA.org/judge—has short videos and details.<br>-Could we send the info by " +
      "email too? (Ask for their card or address.)</p><p>🚫 If not interested:<br>That’s okay! Thanks for your time " +
      "today.</p><h4>🙏 Close</h4><p>Thank you again for taking a few minutes to listen!<br>Community support means so " +
      "much—your help gives students real-world experience and encouragement.<br>Have a great day! 👋</p><h4>📝 Quick " +
      "Tips for Your Visit</h4><ul><li>✅ Dress neatly and smile.</li><li>💬 Speak clearly and take turns " +
      "naturally.</li><li>📄 Always leave a flyer.</li><li>✉️ Ask for an email contact if possible.</li><li>🙏 End with " +
      "thanks, even if they say no.</li></ul>"),
    row("sl-visit-team", "visit", "In-Person Visit: Team", "",
      "<p><i>Churches, Businesses &amp; Community Groups</i></p><h4>🎤 Speaker 1 – Greet &amp; Introduce</h4><p>👋 " +
      "Smile and make eye contact<br>Hi! My name is __________, and these are __________ and __________.<br>-We’re " +
      "competitors in the NCFCA Christian Speech &amp; Debate League—a national organization that helps students " +
      "learn to communicate truth with integrity and grace.</p><p>-We’re hosting a tournament at <b>Salem Church on " +
      "January 28 - 30, 2027,</b> and we’re inviting people from the community to serve as volunteer " +
      "judges.</p><h4>🗂️ Speaker 2 – Share Purpose &amp; Flyer</h4><p>(Hold out flyer while speaking)<br>-We wanted " +
      "to stop by and share this flyer with you.<br>-It explains what the tournament is and how people can volunteer " +
      "to judge.</p><p>-Would your [church/business/organization] be willing to help share this opportunity—maybe in " +
      "a bulletin, email, or by posting this flyer?</p><h4>💬 Speaker 3 – Respond &amp; Offer Next Step</h4><p>✅ If " +
      "yes:<br>That’s wonderful—thank you so much! Judges don’t need any experience, and training is " +
      "provided.</p><p>❓ If unsure / want info:<br>-No problem! The website on the flyer—NCFCA.org/judge—has short " +
      "videos and details.<br>-Could we send the info by email too? (Ask for their card or address.)</p><p>🚫 If not " +
      "interested:<br>That’s okay! Thanks for your time today.</p><h4>🙏 Speaker 1 – Close</h4><p>Thank you again for " +
      "taking a few minutes to listen!<br>Community support means so much—your help gives students real-world " +
      "experience and encouragement.<br>Have a great day! 👋</p><h4>📝 Quick Tips for Your Visit</h4><ul><li>✅ Dress " +
      "neatly and smile.</li><li>💬 Speak clearly and take turns naturally.</li><li>📄 Always leave a flyer.</li><li>✉️ " +
      "Ask for an email contact if possible.</li><li>🙏 End with thanks, even if they say no.</li></ul>"),
    row("sl-email-individual", "email", "Email: to an Individual (brand-new judges only)", "Volunteer Opportunity  - NCFCA Moorhead Qualifier at Salem Church, January 28 - 30, 2027",
      "<p>Greetings!</p><p>The NCFCA Christian Speech &amp; Debate league will soon be hosting a tournament near you. " +
      "We would love you to join us as a volunteer judge and help in our mission to challenge and equip ambassadors " +
      "for Christ to communicate truth with integrity and grace. <a " +
      "href=\"https://www.youtube.com/watch?v=wxBqqGrpOZY\">Your input can make a difference.</a></p><ul><li>Moorhead " +
      "Qualifier</li><li>January 28 - 30, 2027</li><li>Salem Church, 1111 30th Ave S, Moorhead, MN  " +
      "56560</li></ul><p><b>Would you consider volunteering to judge a round of speech or debate?</b></p><p>No " +
      "experience is necessary, and training is provided. We want our students - ages 12-18 - to practice real-world " +
      "communication and get feedback from adults with a variety of perspectives.</p><ul><li>Judging one round " +
      "requires about 3 hours.</li><li>Judges rank the competitors and offer feedback using our online ballot " +
      "system.</li><li>Training resources and information about our league can be found at <a " +
      "href=\"https://ncfca.org/judge\">NCFCA.org/judge</a>.</li><li>Light refreshments will be available, and " +
      "community service hours validated upon request.</li></ul><p>For more details on this tournament, please click " +
      "on this link: <a href=\"https://ncfca.org/tournaments/moorhead-mn-qualifier/\">Moorhead " +
      "Qualifier</a>.</p><p>Thank you for your thoughtful consideration. Please feel free to share this opportunity " +
      "within your community — we are confident it will be a meaningful and rewarding experience for all " +
      "involved.</p><p>If you have any questions or need help with registration, please contact our Judge Recruitment " +
      "Lead, Shaun Carlson at MoorheadJudges@ncfca.org.</p><p>Sincerely,</p><p>[Full Name]<br>[NCFCA Position (e.g., " +
      "NCFCA Parent, NCFCA Local Club Leader]</p><p>Judges must be 18 or older, no longer in high school, and not " +
      "eligible for NCFCA competition during the current season.</p>"),
    row("sl-email-group", "email", "Email: Church / Group / Business (fill in the [brackets])", "Volunteer Opportunity  - NCFCA Moorhead Qualifier at Salem Church on January 28-30, 2027",
      "<p>Greetings!</p><p>The NCFCA Christian Speech &amp; Debate league will soon be hosting a tournament near you. " +
      "We would love for [your church/business/group] to join us in our mission to challenge and equip ambassadors " +
      "for Christ to communicate truth with integrity and grace. <a " +
      "href=\"https://www.youtube.com/watch?v=wxBqqGrpOZY\">Your input can make a difference.</a></p><ul><li>Moorhead " +
      "Qualifier</li><li>January 28 - 30, 2027</li><li>Salem Church, 1111 30th Ave S, Moorhead, MN  " +
      "56560</li></ul><p><b>Would you consider sharing this volunteer opportunity with [insert appropriate " +
      "phrasing]?</b></p><p><u>No experience is necessary, and training is provided.</u> We want our students - ages " +
      "12-18 - to practice real-world communication and get feedback from adults with a variety of " +
      "perspectives.</p><ul><li>Judging one round requires about 3 hours.</li><li>Judges rank the competitors and " +
      "offer feedback using our online ballot system.</li><li>Training resources and information about our league can " +
      "be found at <a href=\"https://ncfca.org/judge\">NCFCA.org/judge</a>.</li><li>Light refreshments will be " +
      "available, and community service hours validated upon request.</li></ul><p>For more details on this " +
      "tournament, please click on this link: <a href=\"https://ncfca.org/tournaments/moorhead-mn-qualifier/\">Moorhead " +
      "Qualifier</a>. In addition, we have the following resources to offer for your use:</p><ul><li><a " +
      "href=\"https://docs.google.com/presentation/d/1MNZmDPvlucMvmanR3oqvyxAAzk6bBnIvGmhNA5JRKSc/edit?usp=sharing\">Tournament " +
      "Flyer</a></li><li><a " +
      "href=\"https://docs.google.com/presentation/d/1ns6Xq5_B6Ut88iQuydZi1f09bOKq7bAf4ft3fxxCrUw/edit?usp=sharing\">Bulletin " +
      "Insert</a></li></ul><p>Thank you for considering this invitation. We are confident that all involved will find " +
      "the experience both meaningful and rewarding.</p><p>If you have any questions or need help with registration, " +
      "please contact our Judge Recruitment Lead, Shaun Carlson, at " +
      "MoorheadJudges@ncfca.org.</p><p>Sincerely,</p><p>[Full Name]<br>[NCFCA Position (e.g., NCFCA Parent, NCFCA " +
      "Local Club Leader]</p><p>Judges must be 18 or older, no longer in high school, and not eligible for NCFCA " +
      "competition during the current season.</p>"),
    row("sl-email-financial", "email", "Email: Financial Institution", "Volunteer Opportunity – NCFCA Moorhead Qualifier at Salem Church on January 28 - 30, 2027",
      "<p>Hello,</p><p>The NCFCA Christian Speech &amp; Debate League is hosting a local tournament, and we invite " +
      "professionals from your financial institution to serve as volunteer judges. This is an excellent opportunity " +
      "to engage with the community and invest in the next generation of communicators and leaders.</p><p><b><u>Event " +
      "Details</u></b></p><p>• Tournament: Moorhead Qualifier</p><p>• Dates: January 28 - 30, 2027</p><p>• Location: " +
      "Salem Church, 1111 30th Ave S, Moorhead, MN  56560</p><p><b>No experience is required—training is " +
      "provided.</b> Each round takes about three hours, and judges offer feedback to students ages 12–18 on their " +
      "communication and critical thinking skills.</p><p><u>Quick Facts:</u></p><p>• Training and registration: <a " +
      "href=\"https://ncfca.org/judge\">ncfca.org/judge</a></p><p>• Light refreshments provided</p><p>• Community " +
      "service verification available</p><p><b>We’d be grateful if you could share this volunteer opportunity with " +
      "your staff.</b></p><p>For more details, please contact Shaun Carlson at MoorheadJudges@ncfca.org.</p><p>Thank " +
      "you for supporting youth development in your community!</p><p>Sincerely,</p><p>[Full Name]<br>[NCFCA Position " +
      "(e.g., NCFCA Parent, NCFCA Local Club Leader]</p>"),
    row("sl-prayer", "prayer", "Praying for Recruitment Efforts", "",
      "<p><b>Praying for Recruitment Efforts</b></p><p><a " +
      "href=\"https://ncfca.org/news/theme-for-day-of-prayer-and-the-2026-27-season/\">Read about this year’s theme: " +
      "Open Doors</a></p><ul><li>“And pray for us, too, <b>that God may open a door for our message, so that we may " +
      "proclaim the mystery of Christ,</b> for which I am in chains. Pray that I may proclaim it clearly, as I " +
      "should.” Colossians 4:3-4 NIV</li><li>Draw inspiration from the three sections on Ambassadors as we work " +
      "together to invite judges to our tournaments, trusting God to open doors through our " +
      "efforts.</li></ul><p><b><u>Pray for ourselves as recruiters:</u></b></p><ul><li><i>“Let us not become weary in " +
      "doing good, for at the proper time we will reap a harvest if we do not give up.” — Galatians " +
      "6:9</i></li><li>Every message, every ask, every reminder matters. Ask God to go before each email, call, and " +
      "conversation—arranging each connection in His timing and for His glory.</li></ul><p><b><u>Pray for our " +
      "potential judges:</u></b></p><ul><li><i>“Therefore encourage one another and build each other up, just as in " +
      "fact you are doing.” — 1 Thessalonians 5:11</i></li><li>Pray that potential judges will feel a joyful " +
      "prompting to serve, not out of obligation but out of genuine willingness. Our hope is that they will encourage " +
      "and be encouraged by judging at the tournament.</li></ul>"),
    row("sl-social-policy", "social", "Social media policy: please read before making any posts", "",
      "<p><b>Please read before making any posts:</b><br><a " +
      "href=\"https://ncfca.org/policies/league-affiliation-policies#outreach-on-behalf-of-ncfca\">Outreach on Behalf " +
      "of NCFCA</a></p><h4>Outreach on Behalf of NCFCA</h4><p>Affiliated families are expected to participate in the " +
      "process of inviting potential community volunteers to serve as judges at tournaments. We also welcome families " +
      "to participate in sharing information about the league with other families who may be interested in " +
      "participating. Our Media page has resources to help.</p><p>Affiliates may share information about NCFCA events " +
      "and tournaments with</p><ul><li>their own friends, family, and local acquaintances</li><li>their own social " +
      "media connections and groups to which they belong</li><li>local organizations, churches, or social groups " +
      "whose members are likely to support our mission</li></ul><p>Affiliates may NOT arrange or pay for wider public " +
      "advertising on behalf of the league without written permission from our Director of Outreach or her " +
      "designee.</p><p><b>Additional Reminders &amp; Guidelines from the Social Media Team:</b></p><ul><li>Remember " +
      "our goal: to let the world know how great NCFCA is and wouldn’t they like to join us!</li><li>Keep it " +
      "lighthearted and mindful of our audience - stay away from any “put-downs.”</li><li>Nametags blurred or covered " +
      "as much as possible. Generally, first names only in interviews.</li><li>Get parental approval for any " +
      "minors.</li><li>Remember the More-than-2 rule. If you’re with a non-family member (and not in a public space " +
      "like the outdoors, a cafeteria, etc) make sure you have another person present.</li><li>Generally, try to " +
      "record in portrait mode opposed to landscape. Know that landscape can still be used!</li><li>Be aware of wind " +
      "or other background noise that may interrupt the audio quality of an interview.</li><li>Always adhere to NCFCA " +
      "guidelines and code of conduct! Plus, never post something you wouldn't want to explain to family, friends, or " +
      "a potential future employer.</li></ul>"),
    row("sl-social-tips", "social", "Social media: general tips", "",
      "<ul><li>Keep it short, friendly, and authentic.</li><li>Include the following information:<ul><li>tournament " +
      "name</li><li>dates</li><li>location</li><li>registration link</li></ul></li><li>Mention <b>“no experience " +
      "needed”</b> and <b>“training provided.”</b><ul><li>Add the <a href=\"https://youtu.be/ocRlhRJk9i0\">Judge " +
      "Experience Preview</a> link if able.</li></ul></li><li>Share a graphic, photo and/or <a " +
      "href=\"https://docs.google.com/document/d/1vpsOj2L5FfzJEMN9w7wGVW5P0KbWiTE0q2XusZmqn9w/edit?tab=t.0#heading=h.nlro0n44c4vo\">video</a><ul><li>Check " +
      "out NCFCA social media for posts to share: Facebook, Instagram</li></ul></li><li>Encourage family and friends " +
      "to tag someone or share.</li></ul>"),
    row("sl-social-sample", "social", "Social media: sample post (Moorhead)", "",
      "<p>✨ Volunteers Needed ✨</p><p>The NCFCA Speech &amp; Debate tournament is coming to Moorhead, MN on January " +
      "28-30, 2027, and we need community judges!</p><p>✅ No experience needed<br>✅ Training provided<br>✅ 2-3 hour " +
      "investment</p><p>Sign up here ➡️ <a " +
      "href=\"https://myplace.ncfca.org/set-judge-tournament/8a24785a-bcc8-46d5-bbc3-20280e5df119\">https://myplace.ncfca.org/set-judge-tournament/8a24785a-bcc8-46d5-bbc3-20280e5df119</a></p><p>Please " +
      "share or tag a friend who might enjoy encouraging our competitors!</p>")
  ];

  var resources = [
    ["res-video-sizzle", "Two-Minute “sizzle reel”", "https://youtu.be/wxBqqGrpOZY", "video", "public"],
    ["res-video-45-1", "45-Second Video Series – 1", "https://youtu.be/ckbvGIpKeZI", "video", "public"],
    ["res-video-45-2", "45-Second Video Series – 2", "https://youtu.be/qvs23i6v66c", "video", "public"],
    ["res-video-45-3", "45-Second Video Series – 3", "https://youtu.be/KWXRNrenQjU", "video", "public"],
    ["res-video-45-4", "45-Second Video Series – 4", "https://youtu.be/c9JM6rIVM8k", "video", "public"],
    ["res-video-45-5", "45-Second Video Series – 5", "https://youtu.be/V5nMcIJFd5o", "video", "public"],
    ["res-video-preview", "Judge Experience Preview", "https://youtu.be/ocRlhRJk9i0", "video", "public"],
    ["res-flyer-full", "Full-Page Flyer", "https://docs.google.com/presentation/d/1MNZmDPvlucMvmanR3oqvyxAAzk6bBnIvGmhNA5JRKSc/edit", "printable", "public"],
    ["res-flyer-half", "Half-Page Flyers", "https://docs.google.com/presentation/d/1dz891qH1xyISatlOR4ZyOmYaf4Y4TyNZW9BOqbFY8EA/edit", "printable", "public"],
    ["res-handouts", "4-to-page Handouts", "https://docs.google.com/presentation/d/1AuSCvaeY5mve2YoOMbawqOT5R5mm4NjXMpB_Qq36Ido/edit", "printable", "public"],
    ["res-bulletin", "Bulletin Insert", "https://docs.google.com/presentation/d/1ns6Xq5_B6Ut88iQuydZi1f09bOKq7bAf4ft3fxxCrUw/edit", "printable", "public"],
    ["res-slide", "Presentation Slide", "https://docs.google.com/presentation/d/1mBbUw8seiC1V6X-CRYvf6qCJ-OFwpxd5P5XS81yBHVk/edit", "printable", "public"],
    ["res-facebook", "Facebook graphic", "https://docs.google.com/presentation/d/1esSy_PwYikVNkDFnSR4TI2UCRPTo3u3mw5r-QsGtZ50/edit", "printable", "public"],
    ["res-instagram", "Instagram graphic", "https://docs.google.com/presentation/d/1mzbPilcDmDk_AefflR3a4zF8FVho1IehtNmopzCqDMI/edit", "printable", "public"],
    ["res-tournament", "Moorhead, MN Qualifier (tournament page)", "https://ncfca.org/tournaments/moorhead-mn-qualifier/", "ncfca", "public"],
    ["res-signup", "Judge sign-up for Moorhead", "https://myplace.ncfca.org/set-judge-tournament/8a24785a-bcc8-46d5-bbc3-20280e5df119", "ncfca", "public"],
    ["res-judge", "Volunteer as a Judge", "https://ncfca.org/judge", "ncfca", "public"],
    ["res-protocols", "Judge Protocols", "https://ncfca.org/judge/judge-protocols/", "ncfca", "public"],
    ["res-speech-prep", "Speech Judge Prep Information", "https://ncfca.org/judge/speech/judge-prep/", "ncfca", "public"],
    ["res-debate-prep", "Debate Judge Prep Information", "https://ncfca.org/judge/debate/judge-prep/", "ncfca", "public"],
    ["res-registration", "Judge Quick-Start Instructions", "https://ncfca.org/judge/judge-registration/", "ncfca", "public"],
    ["res-mission", "Mission, Values, and Beliefs", "https://ncfca.org/policies/mission-values-beliefs", "ncfca", "public"],
    ["res-theme", "Theme for Day of Prayer and the 2026-27 Season: Open Doors", "https://ncfca.org/news/theme-for-day-of-prayer-and-the-2026-27-season/", "link", "members"],
    ["res-outreach", "Outreach on Behalf of NCFCA (policy)", "https://ncfca.org/policies/league-affiliation-policies#outreach-on-behalf-of-ncfca", "link", "members"]
  ];

  scripts.forEach(function (s, i) { s.sort = String(i + 1); });
  return {
    scripts: scripts,
    resources: resources.map(function (r, i) {
      return { id: r[0], title: r[1], url: r[2], category: r[3], audience: r[4], sort: String(i + 1), active: 'TRUE' };
    })
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = GuideLibrary;
}
