-- UCEED 2022 multiple-select questions were marked +4 / -0.19 without partial marks.
-- The official UCEED 2022 Information Brochure (IIT Bombay, section 15) says: +4 for all correct options,
-- +1 for each correct option when nothing wrong is chosen, -1 otherwise.
-- Run once in the Supabase SQL editor. It also marks the submitted UCEED 2022 attempts again,
-- so those students' scores and ranks will change.
begin;

update app.questions q
   set neg_marks = 1, partial = true, updated_at = now()
  from app.papers p
 where p.id = q.paper_id and p.exam = 'UCEED' and p.year = 2022 and q.qtype = 'MSQ';

update app.sections s
   set info = '18 questions · +4 if all correct options are chosen · +1 for each correct option if no wrong option is chosen · −1 otherwise'
  from app.papers p
 where p.id = s.paper_id and p.exam = 'UCEED' and p.year = 2022 and s.qtype = 'MSQ';

select count(app.evaluate_attempt(a.id)) as attempts_marked_again
  from app.attempts a join app.papers p on p.id = a.paper_id
 where p.exam = 'UCEED' and p.year = 2022 and a.status = 'submitted';

commit;
