-- 0448: the starter table is gone, and accounts are still where they belong.
begin;
select plan(2);

select hasnt_table('public', 'profiles', 'the unused starter table is gone');
select has_table('public', 'app_users', 'accounts live in app_users');

select * from finish();
rollback;
