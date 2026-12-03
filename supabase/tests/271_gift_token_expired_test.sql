-- 0271 made the Gift Center's "token expired" (10006) stop the sender. Since
-- 0357 it is about the one key that was sent ('key_expired'): gift_apply_answer
-- marks that key expired and goes on, and stops the sender only when the key
-- was saved that day (test 357).
begin;
create extension if not exists pgtap with schema extensions;

select plan(4);

select is(
  (select kind from internal.gift_classify(200, '{"code":10006,"message":"system fail"}', false, null)),
  'key_expired', '10006 is about the key that was sent');
select is(
  (select error from internal.gift_classify(200, '{"code":10006,"message":"system fail"}', false, null)),
  '10006: system fail', 'and says why');
select is(
  (select kind from internal.gift_classify(200, '{"code":10018,"message":"params error"}', false, null)),
  'retry', 'a wrong player ID is still only that player''s problem');
select is(
  (select kind from internal.gift_classify(200, '{"errorCode":"E004","message":"x"}', false, null)),
  'invalid', 'and a code that does not exist is still a dead code');

select * from finish();
rollback;
