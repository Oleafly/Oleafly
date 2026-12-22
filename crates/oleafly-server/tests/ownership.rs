mod people;

use oleafly_collab_protocol::admin::{Page, SecurityEvent, SecurityEventKind};
use oleafly_collab_protocol::auth::ApiError;
use oleafly_collab_protocol::console::{AdminProject, AdminProjectsPage};
use oleafly_collab_protocol::frames::{MemberChange, MemberChangeKind, ServerFrame};
use oleafly_collab_protocol::ids::{AccountId, SharedProjectId};
use oleafly_collab_protocol::projects::{ProjectMember, ProjectRole, ProjectSummary};
use oleafly_collab_protocol::roles::ServerRole;
use oleafly_server::projects;
use oleafly_server::quotas;
use oleafly_server::test_support::{seed_person, test_config, PersonSeed, TestDevice};
use people::{
    call, connect, grant, next_frame, read, share_project, stage, stage_with, subscribe, Person,
    Stage,
};
use reqwest::{Method, Response, StatusCode};
use serde_json::{json, Value};

async fn person(stage: &Stage, name: &str, role: ServerRole) -> Person {
    let device = TestDevice::generate();
    let tokens = seed_person(
        stage.server.state(),
        PersonSeed {
            name: name.to_owned(),
            email: format!("{}@uni.edu", name.to_lowercase()),
            role,
            device_public_key: device.public_key_b64().to_owned(),
            device_name: format!("{name}'s laptop"),
        },
    )
    .await
    .expect("the person is seeded");
    Person { device, tokens }
}

async fn shared(stage: &Stage, owner: &Person, people: &[&Person]) -> SharedProjectId {
    let project = share_project(&stage.server, owner, "Thesis")
        .await
        .project_id;
    for person in people {
        add(stage, owner, project, person.tokens.account_id).await;
    }
    project
}

async fn add(stage: &Stage, owner: &Person, project: SharedProjectId, account: AccountId) {
    let by = owner.tokens.account_id;
    stage
        .server
        .state()
        .db
        .call(move |conn| projects::grant(conn, project, account, ProjectRole::Viewer, by, 1))
        .await
        .expect("access is granted");
}

async fn hand_over(
    stage: &Stage,
    by: &Person,
    project: SharedProjectId,
    to: AccountId,
) -> Response {
    let path = format!("/api/v1/projects/{project}/owner");
    let body = json!({ "account_id": to });
    call(&stage.server, Method::PUT, &path, by.token(), Some(body)).await
}

async fn reassign(stage: &Stage, by: &Person, project: SharedProjectId, to: AccountId) -> Response {
    let path = format!("/api/v1/admin/projects/{project}/owner");
    let body = json!({ "account_id": to });
    call(&stage.server, Method::PUT, &path, by.token(), Some(body)).await
}

async fn new_owners(stage: &Stage, by: &Person, project: SharedProjectId) -> Response {
    let path = format!("/api/v1/admin/projects/{project}/new-owners");
    call(&stage.server, Method::GET, &path, by.token(), None).await
}

async fn set_status(stage: &Stage, who: &Person, status: &str) {
    let path = format!("/api/v1/admin/members/{}", who.tokens.account_id);
    let body = json!({ "status": status });
    let response = call(
        &stage.server,
        Method::PATCH,
        &path,
        stage.bob.token(),
        Some(body),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
}

async fn refusal(response: Response) -> (StatusCode, String) {
    let status = response.status();
    let error: ApiError = response.json().await.expect("an error body");
    (status, error.code)
}

async fn listed(stage: &Stage, project: SharedProjectId) -> AdminProject {
    let page: AdminProjectsPage = read(
        call(
            &stage.server,
            Method::GET,
            "/api/v1/admin/projects",
            stage.bob.token(),
            None,
        )
        .await,
    )
    .await;
    page.items
        .into_iter()
        .find(|item| item.project_id == project)
        .expect("the project is listed")
}

async fn role_of(stage: &Stage, project: SharedProjectId, who: &Person) -> Option<ProjectRole> {
    let account = who.tokens.account_id;
    stage
        .server
        .state()
        .db
        .call(move |conn| projects::role_of(conn, project, account))
        .await
        .expect("the role reads")
}

async fn owner_events(stage: &Stage) -> Vec<SecurityEvent> {
    let page: Page<SecurityEvent> = read(
        call(
            &stage.server,
            Method::GET,
            "/api/v1/admin/security-log",
            stage.bob.token(),
            None,
        )
        .await,
    )
    .await;
    page.items
        .into_iter()
        .filter(|event| event.kind == SecurityEventKind::ProjectOwnerChanged)
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_owner_hands_a_project_over_and_stays_as_an_editor() {
    let stage = stage().await;
    let project = shared(&stage, &stage.bob, &[&stage.alice]).await;
    let (alice, bob) = (stage.alice.tokens.account_id, stage.bob.tokens.account_id);
    let summary: ProjectSummary = read(hand_over(&stage, &stage.bob, project, alice).await).await;
    assert_eq!(summary.owner.account_id, alice);
    assert_eq!(summary.role, ProjectRole::Editor);
    assert!(!summary.can_transfer);

    let path = format!("/api/v1/projects/{project}");
    let seen: ProjectSummary =
        read(call(&stage.server, Method::GET, &path, stage.alice.token(), None).await).await;
    assert_eq!(seen.role, ProjectRole::Owner);
    assert!(seen.can_transfer);

    let carol = person(&stage, "Carol", ServerRole::Member).await;
    let by_bob = grant(
        &stage.server,
        &stage.bob,
        project,
        &carol,
        ProjectRole::Editor,
    )
    .await;
    assert_eq!(by_bob.status(), StatusCode::FORBIDDEN);
    let by_alice = grant(
        &stage.server,
        &stage.alice,
        project,
        &carol,
        ProjectRole::Editor,
    )
    .await;
    assert_eq!(by_alice.status(), StatusCode::OK);

    let events = owner_events(&stage).await;
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].actor, Some(bob));
    assert_eq!(events[0].target, Some(alice.to_string()));
    assert_eq!(events[0].project_title.as_deref(), Some("Thesis"));
    assert_eq!(events[0].detail["from"], Value::String(bob.to_string()));
    assert_eq!(events[0].detail["by_admin"], Value::Bool(false));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn everyone_with_the_project_open_hears_who_owns_it_now() {
    let stage = stage().await;
    let carol = person(&stage, "Carol", ServerRole::Member).await;
    let project = shared(&stage, &stage.bob, &[&stage.alice, &carol]).await;
    let mut sockets = Vec::new();
    for (who, role) in [
        (&stage.bob, ProjectRole::Editor),
        (&stage.alice, ProjectRole::Owner),
        (&carol, ProjectRole::Viewer),
    ] {
        let mut socket = connect(&stage.server, who).await;
        subscribe(&mut socket, project, 0).await;
        sockets.push((socket, role));
    }
    let alice = stage.alice.tokens.account_id;
    let answered = hand_over(&stage, &stage.bob, project, alice).await;
    assert_eq!(answered.status(), StatusCode::OK);
    for (mut socket, role) in sockets {
        assert_eq!(
            next_frame(&mut socket).await,
            Some(ServerFrame::AccessChanged {
                project_id: project,
                role: Some(role),
                change: Some(MemberChange {
                    account_id: alice,
                    by: stage.bob.tokens.account_id,
                    kind: MemberChangeKind::OwnerChanged,
                }),
                comments: None,
            })
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn someone_who_connects_later_learns_every_owner_so_far() {
    let stage = stage().await;
    let project = shared(&stage, &stage.bob, &[&stage.alice]).await;
    let (alice, bob) = (stage.alice.tokens.account_id, stage.bob.tokens.account_id);
    let owners = |frame: ServerFrame| match frame {
        ServerFrame::Subscribed { owners, .. } => owners,
        other => panic!("not subscribed: {other:?}"),
    };
    let mut socket = connect(&stage.server, &stage.alice).await;
    assert_eq!(owners(subscribe(&mut socket, project, 0).await), [bob]);
    hand_over(&stage, &stage.bob, project, alice).await;
    let mut socket = connect(&stage.server, &stage.alice).await;
    assert_eq!(
        owners(subscribe(&mut socket, project, 0).await),
        [alice, bob]
    );
    hand_over(&stage, &stage.alice, project, bob).await;
    let mut socket = connect(&stage.server, &stage.alice).await;
    assert_eq!(
        owners(subscribe(&mut socket, project, 0).await),
        [bob, alice]
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn only_an_active_member_who_is_not_a_guest_can_be_given_a_project() {
    let stage = stage().await;
    let carol = person(&stage, "Carol", ServerRole::Member).await;
    let dana = person(&stage, "Dana", ServerRole::Member).await;
    let guest = person(&stage, "Gil", ServerRole::Guest).await;
    let project = shared(&stage, &stage.bob, &[&stage.alice, &carol, &guest]).await;
    set_status(&stage, &carol, "suspended").await;
    for who in [
        stage.bob.tokens.account_id,
        carol.tokens.account_id,
        dana.tokens.account_id,
        guest.tokens.account_id,
        AccountId::new_v7(),
    ] {
        assert_eq!(
            refusal(hand_over(&stage, &stage.bob, project, who).await).await,
            (StatusCode::CONFLICT, "new_owner_unavailable".to_owned())
        );
    }
    let by_a_member = hand_over(&stage, &stage.alice, project, stage.alice.tokens.account_id).await;
    assert_eq!(by_a_member.status(), StatusCode::FORBIDDEN);
    let by_a_stranger = hand_over(&stage, &dana, project, dana.tokens.account_id).await;
    assert_eq!(by_a_stranger.status(), StatusCode::NOT_FOUND);
    assert_eq!(
        role_of(&stage, project, &stage.bob).await,
        Some(ProjectRole::Owner)
    );
    assert!(owner_events(&stage).await.is_empty());

    let archive = format!("/api/v1/projects/{project}/archive");
    call(
        &stage.server,
        Method::POST,
        &archive,
        stage.bob.token(),
        None,
    )
    .await;
    let alice = stage.alice.tokens.account_id;
    assert_eq!(
        refusal(hand_over(&stage, &stage.bob, project, alice).await).await,
        (StatusCode::CONFLICT, "project_not_shared".to_owned())
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_admin_gives_an_orphaned_project_to_one_of_its_members() {
    let stage = stage().await;
    let carol = person(&stage, "Carol", ServerRole::Member).await;
    let guest = person(&stage, "Gil", ServerRole::Guest).await;
    let project = shared(&stage, &stage.alice, &[&carol, &guest]).await;
    let to = carol.tokens.account_id;
    assert!(!listed(&stage, project).await.can_reassign);
    assert_eq!(
        refusal(reassign(&stage, &stage.bob, project, to).await).await,
        (StatusCode::CONFLICT, "owner_active".to_owned())
    );

    set_status(&stage, &stage.alice, "suspended").await;
    assert!(listed(&stage, project).await.can_reassign);
    let offered: Vec<ProjectMember> = read(new_owners(&stage, &stage.bob, project).await).await;
    assert_eq!(offered.len(), 1);
    assert_eq!(offered[0].person.account_id, to);

    let outsider = stage.bob.tokens.account_id;
    assert_eq!(
        refusal(reassign(&stage, &stage.bob, project, outsider).await).await,
        (StatusCode::CONFLICT, "new_owner_unavailable".to_owned())
    );
    let given: AdminProject = read(reassign(&stage, &stage.bob, project, to).await).await;
    assert_eq!(given.owner.account_id, to);
    assert!(!given.can_reassign);
    assert_eq!(role_of(&stage, project, &stage.bob).await, None);

    set_status(&stage, &stage.alice, "active").await;
    assert_eq!(
        role_of(&stage, project, &stage.alice).await,
        Some(ProjectRole::Editor)
    );
    let events = owner_events(&stage).await;
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].detail["by_admin"], Value::Bool(true));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn only_an_admin_can_reassign_a_project() {
    let stage = stage().await;
    let maintainer = person(&stage, "Mia", ServerRole::Maintainer).await;
    let project = shared(&stage, &stage.alice, &[&maintainer]).await;
    set_status(&stage, &stage.alice, "suspended").await;
    let to = maintainer.tokens.account_id;
    let answers = [
        reassign(&stage, &maintainer, project, to).await,
        new_owners(&stage, &maintainer, project).await,
    ];
    for answer in answers {
        assert_eq!(answer.status(), StatusCode::FORBIDDEN);
    }
    let missing = SharedProjectId::new_v7();
    let answers = [
        reassign(&stage, &stage.bob, missing, to).await,
        new_owners(&stage, &stage.bob, missing).await,
    ];
    for answer in answers {
        assert_eq!(answer.status(), StatusCode::NOT_FOUND);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_project_only_moves_to_someone_with_room_for_it() {
    let mut config = test_config();
    config.quotas.projects = Some(1);
    config.quotas.storage_mb = Some(1);
    let stage = stage_with(config).await;
    let carol = person(&stage, "Carol", ServerRole::Member).await;
    let project = shared(&stage, &stage.bob, &[&stage.alice, &carol]).await;
    shared(&stage, &stage.alice, &[]).await;
    let full = (StatusCode::CONFLICT, "new_owner_full".to_owned());
    let alice = stage.alice.tokens.account_id;
    assert_eq!(
        refusal(hand_over(&stage, &stage.bob, project, alice).await).await,
        full
    );

    let to = carol.tokens.account_id;
    let size = |bytes: i64| {
        let db = stage.server.state().db.clone();
        async move {
            db.call(move |conn| {
                conn.execute(
                    "UPDATE projects SET file_bytes = ?2 WHERE id = ?1",
                    rusqlite::params![project.to_string(), bytes],
                )?;
                Ok(())
            })
            .await
            .expect("the size is set");
        }
    };
    size(2 * 1024 * 1024).await;
    assert_eq!(
        refusal(hand_over(&stage, &stage.bob, project, to).await).await,
        full
    );
    size(1024).await;
    assert_eq!(
        hand_over(&stage, &stage.bob, project, to).await.status(),
        StatusCode::OK
    );
    let bob = stage.bob.tokens.account_id;
    let used = stage
        .server
        .state()
        .db
        .call(move |conn| {
            Ok((
                quotas::account_bytes(conn, bob)?,
                quotas::account_bytes(conn, to)?,
            ))
        })
        .await
        .expect("the storage reads");
    assert_eq!(used.0, 0);
    assert!(used.1 >= 1024);
}
