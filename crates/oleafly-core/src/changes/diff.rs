use std::ops::Range;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Budget {
    left: u64,
}

impl Budget {
    pub fn new(operations: u64) -> Self {
        Self { left: operations }
    }

    pub(crate) fn spend(&mut self, operations: u64) -> bool {
        match self.left.checked_sub(operations) {
            Some(left) => {
                self.left = left;
                true
            }
            None => {
                self.left = 0;
                false
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Edit {
    pub old: Range<usize>,
    pub new: Range<usize>,
}

pub fn diff<T: PartialEq>(old: &[T], new: &[T], budget: &mut Budget) -> Option<Vec<Edit>> {
    let prefix = old
        .iter()
        .zip(new)
        .take_while(|(left, right)| left == right)
        .count();
    let suffix = old[prefix..]
        .iter()
        .rev()
        .zip(new[prefix..].iter().rev())
        .take_while(|(left, right)| left == right)
        .count();
    if !budget.spend((prefix + suffix) as u64) {
        return None;
    }
    let mut edits = myers(
        &old[prefix..old.len() - suffix],
        &new[prefix..new.len() - suffix],
        budget,
    )?;
    for edit in &mut edits {
        edit.old = edit.old.start + prefix..edit.old.end + prefix;
        edit.new = edit.new.start + prefix..edit.new.end + prefix;
    }
    Some(edits)
}

fn myers<T: PartialEq>(old: &[T], new: &[T], budget: &mut Budget) -> Option<Vec<Edit>> {
    let (old_len, new_len) = (old.len(), new.len());
    if old_len == 0 && new_len == 0 {
        return Some(Vec::new());
    }
    if old_len == 0 || new_len == 0 {
        return Some(vec![Edit {
            old: 0..old_len,
            new: 0..new_len,
        }]);
    }
    if u32::try_from(old_len + new_len).is_err() {
        return None;
    }
    let max = (old_len + new_len) as isize;
    let offset = max + 1;
    let mut frontier = vec![0_u32; (2 * max + 3) as usize];
    let mut trace: Vec<Vec<u32>> = Vec::new();
    for depth in 0..=max {
        trace
            .push(frontier[(offset - depth - 1) as usize..=(offset + depth + 1) as usize].to_vec());
        let mut diagonal = -depth;
        while diagonal <= depth {
            let at = (offset + diagonal) as usize;
            let down =
                diagonal == -depth || (diagonal != depth && frontier[at - 1] < frontier[at + 1]);
            let mut x = if down {
                frontier[at + 1] as usize
            } else {
                frontier[at - 1] as usize + 1
            };
            let mut y = (x as isize - diagonal) as usize;
            let start = x;
            while x < old_len && y < new_len && old[x] == new[y] {
                x += 1;
                y += 1;
            }
            if !budget.spend(1 + (x - start) as u64) {
                return None;
            }
            frontier[at] = x as u32;
            if x >= old_len && y >= new_len {
                return Some(backtrack(&trace, old_len, new_len));
            }
            diagonal += 2;
        }
    }
    None
}

fn backtrack(trace: &[Vec<u32>], old_len: usize, new_len: usize) -> Vec<Edit> {
    let mut x = old_len as isize;
    let mut y = new_len as isize;
    let mut moves: Vec<(usize, usize, usize, usize)> = Vec::new();
    for depth in (0..trace.len() as isize).rev() {
        let window = &trace[depth as usize];
        let read = |diagonal: isize| window[(diagonal + depth + 1) as usize] as isize;
        let diagonal = x - y;
        let down =
            diagonal == -depth || (diagonal != depth && read(diagonal - 1) < read(diagonal + 1));
        let previous_diagonal = if down { diagonal + 1 } else { diagonal - 1 };
        let previous_x = read(previous_diagonal);
        let previous_y = previous_x - previous_diagonal;
        while x > previous_x && y > previous_y {
            x -= 1;
            y -= 1;
        }
        if depth > 0 {
            moves.push((
                previous_x as usize,
                previous_y as usize,
                x as usize,
                y as usize,
            ));
        }
        x = previous_x;
        y = previous_y;
    }
    let mut edits: Vec<Edit> = Vec::new();
    for (from_x, from_y, to_x, to_y) in moves.into_iter().rev() {
        match edits.last_mut() {
            Some(last) if last.old.end == from_x && last.new.end == from_y => {
                last.old.end = to_x;
                last.new.end = to_y;
            }
            _ => edits.push(Edit {
                old: from_x..to_x,
                new: from_y..to_y,
            }),
        }
    }
    edits
}
