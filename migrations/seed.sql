-- Sample data so the prototype doesn't look empty. Do NOT run this in production.
INSERT INTO voters (id, email) VALUES
  (1, 'resident1@example.org'), (2, 'resident2@example.org'), (3, 'resident3@example.org'),
  (4, 'resident4@example.org'), (5, 'resident5@example.org'), (6, 'resident6@example.org');

INSERT INTO ideas (id, title, body, category, author_id, moderation, status) VALUES
  (1, 'Protected bike lane on Main Street', 'Paint-only lanes feel unsafe with delivery trucks double-parking. Physical separation (curbs or posts) from downtown to the library would get more people riding.', 'Transportation', 1, 'approved', 'under_review'),
  (2, 'More shade trees at bus stops', 'Several stops have no shelter and no shade. Waiting 20 minutes in July sun is rough, especially for seniors.', 'Parks & Environment', 2, 'approved', 'open'),
  (3, 'Crosswalk with flashing beacon near the elementary school', 'Kids cross a four-lane road at an unmarked spot before and after school.', 'Safety', 3, 'approved', 'brought_to_council'),
  (4, 'Extend library hours on weekends', 'The library closes at 5pm on Saturday and is closed Sunday. Many working families can only go on weekends.', 'Community Services', 4, 'approved', 'open'),
  (5, 'Public restrooms in the downtown park', 'Events draw crowds but there is nowhere to go. Even a staffed seasonal restroom would help.', 'Parks & Environment', 5, 'approved', 'done'),
  (6, 'Bike lanes downtown', 'We need safer bike lanes downtown.', 'Transportation', 6, 'pending', 'open'),
  (7, 'Community garden on the vacant lot by the rec center', 'The lot has been empty for years. A garden would give apartment residents space to grow food.', 'Parks & Environment', 2, 'pending', 'open');

INSERT INTO votes (idea_id, voter_id) VALUES
  (1,1),(1,2),(1,3),(1,4),(1,5),(1,6),
  (2,1),(2,3),(2,5),(2,6),
  (3,2),(3,3),(3,4),(3,5),(3,6),
  (4,4),(4,6),
  (5,1),(5,2),(5,3),
  (6,6);
